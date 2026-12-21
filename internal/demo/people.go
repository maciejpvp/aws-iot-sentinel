package demo

import (
	"fmt"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

const Population = 100

// InputSHA256 pins the isolated, deterministic NYC fixture, never a request parameter.
const InputSHA256 = "b560e818473b024814f9ed00bab324d6101110bdd9cab0a96be02846b3129971"

// E2ESHA256 pins cmd/seed -preset e2e for the dev cycle.
const E2ESHA256 = "83e6f9166d67ae95dc96948eba233c8d87d19fa77a611de54f7770d3d8c8d16c"

// HistorySHA256 pins the default 90-day local seed. Custom pins come from the operator.
const HistorySHA256 = "a8947e5ef2d0464c7dfcc57e02f9d6bcbf6ad8e5baa1cbeb4d7cdd47865b0c7a"

func Trusted(input, pin string) bool {
	return input == InputSHA256 || input == E2ESHA256 || input == HistorySHA256 || len(pin) == 64 && input == pin
}

type Device = v1.Device
type Person = v1.Person

func Devices() map[string]Device {
	names := []string{"Mira", "Kai", "Jan", "Mika", "Leo", "Ada", "Iris", "Jules", "Ari", "Emil", "Olive", "Alex", "Ren", "Rosa", "Luca", "Noa", "Jones", "Taylor", "Asha", "Sam", "Sasha", "Ida", "Max", "Anya", "Finn", "Alysa"}
	out := map[string]Device{}
	for i, name := range names {
		id := fmt.Sprintf("p%03d", i+1)
		if name == "Alysa" {
			id = "p042"
		}
		out[id] = Device{ID: id, Owner: Person{FirstName: name, LastName: []string{"Vale", "Reed", "Lin", "Roy", "Berg"}[i%5], Age: 19 + i*7%54, Nationality: []string{"PL", "US", "CA", "FR", "JP", "DE"}[i%6]}}
	}
	given := []string{"Dara", "Elif", "Hana", "Akira", "Omar", "Maya", "Lena", "Amir", "Sofia", "Kofi", "Tara", "Nina", "Yara", "Hugo", "Mateo", "Zofia", "Nadia", "Oscar", "Tomas", "Joao", "Ewa", "Amina", "Mila", "Kiran", "Kenji", "An", "Zara", "Otto", "Zane", "Lara", "Amara", "Ivo", "Eva", "Yuna", "Marc", "Fatima", "Ravi"}
	family := []string{"Nowak", "Cruz", "Kato", "Park", "Neri", "Kovac", "Shah", "Martin", "Klein", "Costa", "Chen", "Singh", "Kim", "Silva", "Bello", "Ortiz", "Patel", "Meyer", "Ali"}
	nations := []string{"BR", "IN", "NG", "AU", "KR", "AR", "TR", "IE", "ZA", "IT", "ES", "GB", "MX", "SE", "GH", "NZ", "VN", "PT", "EG", "KE", "NL", "GR", "PH"}
	for i := 26; i <= Population; i++ {
		id := fmt.Sprintf("p%03d", i)
		if _, ok := out[id]; ok {
			continue
		}
		n := i - 26
		out[id] = Device{ID: id, Owner: Person{FirstName: given[n%len(given)], LastName: family[n%len(family)], Age: 18 + n*31%71, Nationality: nations[n%len(nations)]}}
	}
	return out
}

// Companions share a commute in the fixture, independent of detected encounters.
var Companions = map[string]string{"p017": "p042", "p042": "p017"}
