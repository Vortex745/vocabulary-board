package model

type SpaceKind string

const (
	SpacePublic SpaceKind = "public"
	SpaceVault  SpaceKind = "vault"
)

type Category struct {
	ID        string    `json:"id"`
	Space     SpaceKind `json:"space"`
	Name      string    `json:"name"`
	SortOrder int       `json:"sortOrder"`
	CreatedAt string    `json:"createdAt"`
	UpdatedAt string    `json:"updatedAt"`
}

type Prompt struct {
	ID           string    `json:"id"`
	Space        SpaceKind `json:"space"`
	CategoryID   *string   `json:"categoryId"`
	Title        string    `json:"title"`
	Content      string    `json:"content"`
	Note         string    `json:"note"`
	Tags         []string  `json:"tags"`
	IsFavorite   bool      `json:"isFavorite"`
	CopyCount    int       `json:"copyCount"`
	LastCopiedAt *string   `json:"lastCopiedAt"`
	CreatedAt    string    `json:"createdAt"`
	UpdatedAt    string    `json:"updatedAt"`
	DeletedAt    *string   `json:"deletedAt"`
}

type VaultStatus struct {
	Initialized bool `json:"initialized"`
	Unlocked    bool `json:"unlocked"`
}

type AppSettings struct {
	Theme        string `json:"theme"`
	GlobalHotkey string `json:"globalHotkey"`
	HideOnCopy   bool   `json:"hideOnCopy"`
	DataDir      string `json:"dataDir"`
}
