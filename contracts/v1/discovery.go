package v1

type DiscoveryRules struct {
	Days, Minutes, CoverageMinutes, Crowd int
	Jaccard                               float64
}

type Discovery struct {
	Version int
	Release string
	Zone    string
	Cutoff  int64
	Rules   DiscoveryRules
	Weeks   []DiscoveryWeek
}

type DiscoveryWeek struct {
	Start       string
	From, Until int64
	Groups      []Community
	Edges       []Connection
	Uncertain   []string
	Rejected    map[string]int
}

type Community struct {
	ID       string   `json:"group_id"`
	Kind     string   `json:"kind"`
	Members  []string `json:"members"`
	Edges    []int    `json:"edge_ids"`
	Previous []string `json:"predecessors"`
}

type Connection struct {
	A, B                                                  string
	Minutes, Days, Observed, Moving, Stationary, Excluded int
	Episodes                                              []string
}
