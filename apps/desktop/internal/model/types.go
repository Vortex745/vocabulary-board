package model

import "errors"

type SpaceKind string

const (
	SpacePublic SpaceKind = "public"
	SpaceVault  SpaceKind = "vault"
)

type ThemeMode string

const (
	ThemeLight  ThemeMode = "light"
	ThemeDark   ThemeMode = "dark"
	ThemeSystem ThemeMode = "system"
)

type PromptSortBy string

const (
	SortByUpdatedAt PromptSortBy = "updatedAt"
	SortByCopyCount PromptSortBy = "copyCount"
	SortByCreatedAt PromptSortBy = "createdAt"
)

type TodoScope string

const (
	TodoScopeShort TodoScope = "short"
	TodoScopeLong  TodoScope = "long"
)

var (
	ErrNotFound                = errors.New("record not found")
	ErrValidation              = errors.New("validation error")
	ErrVaultNotInitialized     = errors.New("vault is not initialized")
	ErrVaultAlreadyInitialized = errors.New("vault is already initialized")
	ErrInvalidPassword         = errors.New("invalid vault password")
	ErrInvalidConfirmPhrase    = errors.New("invalid confirmation phrase")
	ErrSameSpace               = errors.New("prompt is already in target space")
	ErrPromptInTrash           = errors.New("prompt is in trash")
)

type Category struct {
	ID        string    `json:"id"`
	Space     SpaceKind `json:"space"`
	Name      string    `json:"name"`
	SortOrder int       `json:"sortOrder"`
	CreatedAt string    `json:"createdAt"`
	UpdatedAt string    `json:"updatedAt"`
}

type Tag struct {
	ID        string    `json:"id"`
	Space     SpaceKind `json:"space"`
	Name      string    `json:"name"`
	CreatedAt string    `json:"createdAt"`
	UpdatedAt string    `json:"updatedAt"`
}

type Todo struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Note        string    `json:"note"`
	Scope       TodoScope `json:"scope"`
	DueDate     *string   `json:"dueDate"`
	Completed   bool      `json:"completed"`
	SortOrder   int       `json:"sortOrder"`
	CreatedAt   string    `json:"createdAt"`
	UpdatedAt   string    `json:"updatedAt"`
	CompletedAt *string   `json:"completedAt"`
}

type Prompt struct {
	ID           string    `json:"id"`
	Space        SpaceKind `json:"space"`
	CategoryID   *string   `json:"categoryId"`
	Title        string    `json:"title"`
	Content      string    `json:"content"`
	Tags         []string  `json:"tags"`
	InBoard      bool      `json:"inBoard"`
	CopyCount    int       `json:"copyCount"`
	LastCopiedAt *string   `json:"lastCopiedAt"`
	CreatedAt    string    `json:"createdAt"`
	UpdatedAt    string    `json:"updatedAt"`
	DeletedAt    *string   `json:"deletedAt"`
}

type PromptFilter struct {
	Space       SpaceKind    `json:"space"`
	CategoryID  string       `json:"categoryId"`
	OnlyInBoard bool         `json:"onlyInBoard"`
	OnlyTrash   bool         `json:"onlyTrash"`
	Tag         string       `json:"tag"`
	Query       string       `json:"query"`
	SortBy      PromptSortBy `json:"sortBy"`
}

type CreatePromptInput struct {
	Space      SpaceKind `json:"space"`
	CategoryID *string   `json:"categoryId"`
	Title      string    `json:"title"`
	Content    string    `json:"content"`
	Tags       []string  `json:"tags"`
	InBoard    bool      `json:"inBoard"`
}

type UpdatePromptInput struct {
	CategoryID *string  `json:"categoryId"`
	Title      string   `json:"title"`
	Content    string   `json:"content"`
	Tags       []string `json:"tags"`
	InBoard    bool     `json:"inBoard"`
}

type VaultStatus struct {
	Initialized bool `json:"initialized"`
	Unlocked    bool `json:"unlocked"`
}

type VaultAuthResult struct {
	Token string `json:"token"`
}

type VaultMeta struct {
	KDFSalt         []byte
	KDFTime         uint32
	KDFMemory       uint32
	KDFThreads      uint8
	WrappedDEK      []byte
	WrappedDEKNonce []byte
	UpdatedAt       string
}

type VaultPromptPayload struct {
	Title   string   `json:"title"`
	Content string   `json:"content"`
	Tags    []string `json:"tags"`
}

type AppSettings struct {
	Theme        string `json:"theme"`
	GlobalHotkey string `json:"globalHotkey"`
	HideOnCopy   bool   `json:"hideOnCopy"`
	DataDir      string `json:"dataDir"`
	HotkeyError  string `json:"hotkeyError,omitempty"`
}

type AppSettingsPatch struct {
	Theme        *ThemeMode `json:"theme,omitempty"`
	GlobalHotkey *string    `json:"globalHotkey,omitempty"`
	HideOnCopy   *bool      `json:"hideOnCopy,omitempty"`
}

type WindowState struct {
	BoardMode bool `json:"boardMode"`
	Pinned    bool `json:"pinned"`
}
