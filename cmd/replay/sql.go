package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// Local integration adapter for the Trino statement protocol. Only SQL wrappers
// (catalog, testing DDL and materialization) live here. Athena shares each SELECT.
type trino string

func (server trino) query(ctx context.Context, sql string, output io.Writer) error {
	address := string(server) + "/v1/statement"
	method := http.MethodPost
	var body io.Reader = strings.NewReader(sql)
	client := http.Client{Timeout: 90 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for address != "" {
		u, err := url.Parse(address)
		if err != nil || u.Hostname() != "127.0.0.1" || u.Scheme != "http" || u.Scheme+"://"+u.Host != string(server) {
			return fmt.Errorf("expected local Trino")
		}
		req, err := http.NewRequestWithContext(ctx, method, address, body)
		if err != nil {
			return err
		}
		req.Header.Set("X-Trino-User", "sentinel")
		req.Header.Set("X-Trino-Catalog", "dev")
		req.Header.Set("X-Trino-Schema", "lab")
		res, err := client.Do(req)
		if err != nil {
			return err
		}
		var page struct {
			NextURI string
			Columns []struct{ Name string }
			Data    [][]any
			Error   *struct{ Message string }
		}
		dec := json.NewDecoder(res.Body)
		dec.UseNumber()
		err = dec.Decode(&page)
		res.Body.Close()
		if res.StatusCode != 200 || err != nil {
			return fmt.Errorf("Trino response %d: %v", res.StatusCode, err)
		}
		if page.Error != nil {
			return fmt.Errorf("Trino: %s", page.Error.Message)
		}
		if output != nil {
			enc := json.NewEncoder(output)
			for _, row := range page.Data {
				if len(row) != len(page.Columns) {
					return fmt.Errorf("invalid Trino row")
				}
				record := map[string]any{}
				for i, c := range page.Columns {
					record[c.Name] = row[i]
				}
				if err := enc.Encode(record); err != nil {
					return err
				}
			}
		}
		method, address, body = http.MethodGet, page.NextURI, nil
	}
	return nil
}

func sqlStage(ctx context.Context, root *os.Root, server trino) error {
	if err := server.query(ctx, "CREATE SCHEMA IF NOT EXISTS dev.lab", nil); err != nil {
		return err
	}
	var spec struct {
		Tables map[string]struct{ Columns []struct{ Name, Type string } }
	}
	data, err := os.ReadFile("contracts/v1/tables.json")
	if err != nil {
		return err
	}
	if err = json.Unmarshal(data, &spec); err != nil {
		return err
	}
	for _, name := range []string{"positions", "visits", "places", "routes", "trips", "encounters", "confirmations"} {
		var columns []string
		path, table := "features/"+name, "features."+name
		if name == "positions" {
			path, table = name, "clean.positions"
		}
		for _, c := range spec.Tables[table].Columns {
			typ := c.Type
			if typ == "string" {
				typ = "varchar"
			}
			columns = append(columns, c.Name+" "+typ)
		}
		if name == "confirmations" {
			columns = []string{"visit_id varchar, decision_ms bigint, confirmed_ms bigint, lower_ms bigint, upper_ms bigint"}
		}
		ddl := fmt.Sprintf("CREATE TABLE IF NOT EXISTS %s (%s) WITH (format='PARQUET', external_location='local:///%s/')", name, strings.Join(columns, ","), path)
		if err := server.query(ctx, ddl, nil); err != nil {
			return fmt.Errorf("load %s: %w", name, err)
		}
	}
	if err := root.MkdirAll("sql", 0700); err != nil {
		return err
	}
	for _, name := range []string{"minutes", "hourly", "stays", "departures", "votes", "claims", "workplaces", "rhythm", "flows", "pair_day", "next_place", "activity", "metrics"} {
		query, err := os.ReadFile("analytics/sql/" + name + ".sql")
		if err != nil {
			return err
		}
		fmt.Println("stage=sql table=" + name)
		if err := server.query(ctx, "DROP TABLE IF EXISTS "+name, nil); err != nil {
			return err
		}
		statement := "CREATE TABLE " + name + " WITH (format='PARQUET') AS "
		if name == "minutes" {
			// Each UTC partition contains complete minute windows. Bound Trino's ranking state.
			raw, err := root.ReadFile("control/nyc/v01/clean.json")
			if err != nil {
				return err
			}
			var m struct {
				Partitions []struct {
					Date string `json:"event_date"`
				} `json:"partitions"`
			}
			if err = json.Unmarshal(raw, &m); err != nil {
				return err
			}
			for i := 0; i < len(m.Partitions); i += 4 {
				var paths []string
				var first, last time.Time
				for _, p := range m.Partitions[i:min(i+4, len(m.Partitions))] {
					if last, err = time.Parse(time.DateOnly, p.Date); err != nil {
						return err
					}
					if first.IsZero() {
						first = last
					}
					paths = append(paths, "'"+p.Date+".parquet'")
				}
				// Let Parquet skip unrelated row groups before evaluating the path filter.
				source := fmt.Sprintf(`(SELECT * FROM positions WHERE measured_ms >= %d AND measured_ms < %d AND regexp_extract("$path", '[^/]+$') IN (%s))`, first.UnixMilli(), last.AddDate(0, 0, 1).UnixMilli(), strings.Join(paths, ","))
				if err = server.query(ctx, statement+strings.Replace(string(query), "FROM positions", "FROM "+source, 1), nil); err != nil {
					return err
				}
				statement = "INSERT INTO minutes "
			}
		} else if err := server.query(ctx, statement+string(query), nil); err != nil {
			return err
		}
		if name == "activity" {
			if err := checkActivity(ctx, server, string(query)); err != nil {
				return err
			}
		}
		if name == "next_place" {
			if err := checkHistory(ctx, server, string(query)); err != nil {
				return err
			}
		}
		if name == "minutes" {
			continue
		}
		f, err := root.Create("sql/" + name + ".jsonl")
		if err != nil {
			return err
		}
		err = server.query(ctx, "SELECT * FROM "+name, f)
		closeErr := f.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

// Re-run the actual SELECT without the final day. No prior prediction may change.
func checkHistory(ctx context.Context, server trino, sql string) error {
	subset := "(SELECT * FROM departures WHERE local_date < (SELECT max(local_date) FROM departures))"
	prefix := strings.ReplaceAll(sql, "departures", subset)
	query := "WITH replay AS (" + prefix + "), prior AS (SELECT * FROM next_place WHERE local_date < (SELECT max(local_date) FROM departures)) " +
		"SELECT * FROM ((SELECT * FROM replay EXCEPT SELECT * FROM prior) UNION ALL (SELECT * FROM prior EXCEPT SELECT * FROM replay)) LIMIT 1"
	var differences bytes.Buffer
	if err := server.query(ctx, query, &differences); err != nil {
		return err
	}
	if differences.Len() != 0 {
		return fmt.Errorf("future observations changed historical predictions")
	}
	return nil
}

// Four Mondays in January, plus a future cell. The target must not enter its own median.
func checkActivity(ctx context.Context, server trino, sql string) error {
	const fixture = `(SELECT 'a' AS cell_id, 1767618000000 + d*BIGINT '604800000' AS hour_ms,
	1767618000000 + d*BIGINT '604800000' + 3600000 AS known_ms, n AS device_minutes
	FROM (VALUES (0,2),(1,4),(2,8),(3,10),(4,99)) AS history(d,n)
	UNION ALL SELECT 'future',1770037200000,1770040800000,1)`
	query := "WITH replay AS (" + strings.ReplaceAll(sql, "hourly", fixture) + `)
	SELECT count(*) AS failures FROM replay WHERE hour_ms=1770037200000
	HAVING count(*)<>1 OR count_if(cell_id='a' AND sample_hours=4 AND baseline=10 AND predicted_device_minutes=6 AND actual=99)<>1`
	var failures bytes.Buffer
	if err := server.query(ctx, query, &failures); err != nil {
		return err
	}
	if failures.Len() != 0 {
		return fmt.Errorf("incorrect activity forecast or target leakage")
	}
	return nil
}
