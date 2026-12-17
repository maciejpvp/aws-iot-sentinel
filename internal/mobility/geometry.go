package mobility

import (
	"math"
	"slices"
)

type point struct {
	ms   int64
	x, y float64
}

// Each observation gets one vote. Accuracy is gated before this calculation.
func center(points []point) (x, y, radius float64) {
	values := make([]float64, len(points))
	for i, p := range points {
		values[i] = p.x
	}
	x = median(values)
	for i, p := range points {
		values[i] = p.y
	}
	y = median(values)
	for i, p := range points {
		values[i] = math.Hypot(p.x-x, p.y-y)
	}
	slices.Sort(values)
	// Nearest rank: at least 90% of the samples must fit within this radius.
	return x, y, values[len(values)-1-len(values)/10]
}

func median(values []float64) float64 {
	slices.Sort(values)
	n := len(values)
	return (values[(n-1)/2] + values[n/2]) / 2
}
