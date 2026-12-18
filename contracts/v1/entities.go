package v1

import (
	"encoding/json/v2"
	"errors"
)

const EntityKey = "raw/entities/v1/devices.json"

type Person struct {
	ID          string `json:"id,omitempty"`
	FirstName   string `json:"firstName"`
	LastName    string `json:"lastName"`
	Age         int    `json:"age"`
	Nationality string `json:"nationality"`
	Occupation  string `json:"occupation,omitempty"`
}
type Device struct {
	ID    string
	Owner Person
}

func DecodeDevices(data []byte) (map[string]Device, error) {
	var devices []Device
	if json.Unmarshal(data, &devices, json.RejectUnknownMembers(true)) != nil || len(devices) == 0 {
		return nil, errors.New("invalid device registry")
	}
	owners := map[string]Person{}
	out := map[string]Device{}
	for _, d := range devices {
		p := d.Owner
		old, ok := owners[p.ID]
		if !validID(d.ID) || !validID(p.ID) || out[d.ID].ID != "" || ok && old != p || p.Age < 18 || p.Age > 120 || p.Nationality == "" || p.FirstName == "" || p.LastName == "" || p.Occupation == "" {
			return nil, errors.New("invalid device assignment")
		}
		owners[p.ID] = p
		out[d.ID] = d
	}
	return out, nil
}
