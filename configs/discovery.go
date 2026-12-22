package configs

import v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"

func Discovery() v1.DiscoveryRules {
	return v1.DiscoveryRules{Days: 3, Minutes: 30, CoverageMinutes: 720, Crowd: 5, Jaccard: 0.5}
}
