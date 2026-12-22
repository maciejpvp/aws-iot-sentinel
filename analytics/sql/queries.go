// Package sql supplies the same ordered SELECTs to Trino and Athena.
package sql

import "embed"

//go:embed *.sql
var queries embed.FS

func Order() []string {
	return []string{"minutes", "coverage", "hourly", "stays", "departures", "votes", "claims", "workplaces", "rhythm", "flows", "pair_day", "next_place", "activity", "metrics"}
}
func Select(name string) ([]byte, error) { return queries.ReadFile(name + ".sql") }
