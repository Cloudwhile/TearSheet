package model

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"time"
)

var (
	ErrPlaintextLeakDetected      = errors.New("redacted span still contains plaintext or tokenRef")
	ErrConfidentialSheetForbidden = errors.New("confidential_kraft sheet cannot be shared to cloud")
	ErrGuestAppendDisabled        = errors.New("guest todo append is disabled by sheet owner")
	ErrInvalidOperation           = errors.New("invalid share operation")
	ErrBlockNotFound              = errors.New("target block not found")
)

type TearSheet struct {
	ID             string             `json:"id"`
	Seed           int64              `json:"seed"`
	Title          string             `json:"title"`
	Subtitle       string             `json:"subtitle,omitempty"`
	SheetKind      string             `json:"sheetKind,omitempty"`
	DueAt          *int64             `json:"dueAt,omitempty"`
	Stock          string             `json:"stock"`
	CustomBgColor  string             `json:"customBgColor,omitempty"`
	CustomBgImage  string             `json:"customBgImage,omitempty"`
	CustomBgVeil   *float64           `json:"customBgVeil,omitempty"`
	HeaderStamp    *HeaderStamp       `json:"headerStamp"`
	Stickers       []StickerPlacement `json:"stickers,omitempty"`
	Blocks         []Block            `json:"blocks"`
	ShareMeta      *ShareMeta         `json:"shareMeta,omitempty"`
	PinnedToWidget bool               `json:"pinnedToWidget,omitempty"`
	CreatedAt      int64              `json:"createdAt"`
	UpdatedAt      int64              `json:"updatedAt"`
}

type HeaderStamp struct {
	Label string `json:"label"`
	Tone  string `json:"tone"`
}

type StickerPlacement struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Anchor string `json:"anchor"`
}

type Block struct {
	ID          string      `json:"id"`
	Type        string      `json:"type"`
	Checked     *bool       `json:"checked,omitempty"`
	CheckedBy   *CheckedBy  `json:"checkedBy,omitempty"`
	DueAt       *int64      `json:"dueAt,omitempty"`
	CalloutTone string      `json:"calloutTone,omitempty"`
	Spans       []Span      `json:"spans,omitempty"`
	Stamps      []StampMark `json:"stamps,omitempty"`
	Image       *ImageBlock `json:"image,omitempty"`
}

type CheckedBy struct {
	Nickname string `json:"nickname"`
	InkColor string `json:"inkColor"`
	At       int64  `json:"at"`
}

type Span struct {
	Kind          string `json:"kind"`
	Text          string `json:"text,omitempty"`
	Color         string `json:"color,omitempty"`
	Bold          bool   `json:"bold,omitempty"`
	Italic        bool   `json:"italic,omitempty"`
	Underline     bool   `json:"underline,omitempty"`
	Strikethrough bool   `json:"strikethrough,omitempty"`
	TextColor     string `json:"textColor,omitempty"`
	BgColor       string `json:"bgColor,omitempty"`
	FontSize      string `json:"fontSize,omitempty"`
	Masked        bool   `json:"masked,omitempty"`
	Len           int    `json:"len,omitempty"`
	PIIType       string `json:"piiType,omitempty"`
	TokenRef      string `json:"tokenRef,omitempty"`
}

type StampMark struct {
	ID           string `json:"id"`
	Label        string `json:"label"`
	By           string `json:"by"`
	ByClientID   string `json:"byClientId,omitempty"`
	InkColor     string `json:"inkColor"`
	ImageDataUrl string `json:"imageDataUrl,omitempty"`
	SeedOffset   int    `json:"seedOffset"`
	At           int64  `json:"at"`
}

type ImageBlock struct {
	LocalDataUrl string      `json:"localDataUrl,omitempty"`
	RemoteUrl    string      `json:"remoteUrl,omitempty"`
	Width        int         `json:"width,omitempty"`
	Height       int         `json:"height,omitempty"`
	Caption      string      `json:"caption,omitempty"`
	Filter       string      `json:"filter,omitempty"`
	WashiColor   string      `json:"washiColor,omitempty"`
	Masks        []ImageMask `json:"masks,omitempty"`
}

type ImageMask struct {
	ID string  `json:"id"`
	X  float64 `json:"x"`
	Y  float64 `json:"y"`
	W  float64 `json:"w"`
	H  float64 `json:"h"`
}

type ShareMeta struct {
	ShortID          string `json:"shortId,omitempty"`
	ShareURL         string `json:"shareUrl,omitempty"`
	OwnerToken       string `json:"ownerToken,omitempty"`
	ExpiresAt        int64  `json:"expiresAt,omitempty"`
	AllowGuestAppend bool   `json:"allowGuestAppend,omitempty"`
	Rev              int64  `json:"rev,omitempty"`
}

type Actor struct {
	ClientID string `json:"clientId,omitempty"`
	Nickname string `json:"nickname"`
	InkColor string `json:"inkColor"`
}

type ShareOp struct {
	OpID       string     `json:"opId"`
	Type       string     `json:"type"` // toggle_todo | add_stamp | remove_stamp | append_todo
	BlockID    string     `json:"blockId,omitempty"`
	Checked    *bool      `json:"checked,omitempty"`
	Stamp      *StampMark `json:"stamp,omitempty"`
	StampID    string     `json:"stampId,omitempty"`
	TodoText   string     `json:"todoText,omitempty"`
	Actor      Actor      `json:"actor"`
	OwnerToken string     `json:"-"`
	IsOwner    bool       `json:"-"`
}

func isSafeStampColor(c string) bool {
	c = strings.TrimSpace(c)
	if len(c) != 4 && len(c) != 7 {
		return false
	}
	if c[0] != '#' {
		return false
	}
	for i := 1; i < len(c); i++ {
		ch := c[i]
		if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F')) {
			return false
		}
	}
	return true
}

func sanitizeStampImageDataUrl(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 393216 {
		return ""
	}
	if strings.HasPrefix(trimmed, "data:image/webp;base64,") ||
		strings.HasPrefix(trimmed, "data:image/png;base64,") ||
		strings.HasPrefix(trimmed, "data:image/jpeg;base64,") ||
		strings.HasPrefix(trimmed, "data:image/gif;base64,") {
		return trimmed
	}
	return ""
}

func sanitizeSheetCustomBgImage(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 524288 {
		return ""
	}
	if strings.HasPrefix(trimmed, "/uploads/") {
		if idx := strings.IndexByte(trimmed, '?'); idx >= 0 {
			trimmed = trimmed[:idx]
		}
		if strings.Contains(trimmed, "..") {
			return ""
		}
		return trimmed
	}
	if strings.HasPrefix(trimmed, "data:image/webp;base64,") ||
		strings.HasPrefix(trimmed, "data:image/png;base64,") ||
		strings.HasPrefix(trimmed, "data:image/jpeg;base64,") {
		return trimmed
	}
	return ""
}

// ValidateAndSanitizeSharedSheet acts as the server-side second line of defense:
// 1. Rejects confidential_kraft sheets from ever touching cloud storage.
// 2. Rejects any redacted/masked span that still carries plaintext or tokenRef.
// 3. Strips any residual ownerMeta tokens and raw image mask coordinates.
func ValidateAndSanitizeSharedSheet(sheet *TearSheet) error {
	if sheet == nil {
		return errors.New("sheet is nil")
	}
	if strings.TrimSpace(sheet.Title) == "" {
		return errors.New("sheet title is required")
	}
	if sheet.Stock == "confidential_kraft" {
		return ErrConfidentialSheetForbidden
	}
	validStocks := map[string]bool{
		"lined": true, "grid": true, "dot": true, "receipt": true,
	}
	if !validStocks[sheet.Stock] {
		sheet.Stock = "lined"
	}
	if !isSafeStampColor(sheet.CustomBgColor) {
		sheet.CustomBgColor = ""
	}
	sheet.CustomBgImage = sanitizeSheetCustomBgImage(sheet.CustomBgImage)
	if sheet.CustomBgVeil != nil {
		v := *sheet.CustomBgVeil
		if v < 0 {
			v = 0
		} else if v > 0.95 {
			v = 0.95
		}
		sheet.CustomBgVeil = &v
	}
	sheet.ShareMeta = nil
	sheet.PinnedToWidget = false

	for bi := range sheet.Blocks {
		b := &sheet.Blocks[bi]
		for si := range b.Spans {
			sp := &b.Spans[si]
			if sp.Kind == "redacted" || sp.Masked {
				if sp.Text != "" || sp.TokenRef != "" {
					return fmt.Errorf("%w at block %s span %d", ErrPlaintextLeakDetected, b.ID, si)
				}
				sp.Kind = "redacted"
				sp.Masked = true
				if sp.Len <= 0 {
					sp.Len = 6
				}
				if sp.Len > 128 {
					sp.Len = 128
				}
			} else if sp.TokenRef != "" {
				return fmt.Errorf("%w: non-redacted span carries tokenRef at block %s", ErrPlaintextLeakDetected, b.ID)
			}
		}
		for sti := range b.Stamps {
			b.Stamps[sti].ImageDataUrl = sanitizeStampImageDataUrl(b.Stamps[sti].ImageDataUrl)
		}
		if b.Image != nil {
			// Masks must already be burned into pixels before upload; strip raw coordinates & transient query keys.
			b.Image.Masks = nil
			if idx := strings.IndexByte(b.Image.RemoteUrl, '?'); idx >= 0 {
				b.Image.RemoteUrl = b.Image.RemoteUrl[:idx]
			}
		}
	}
	return nil
}

func ApplyOpToSheet(sheet *TearSheet, op ShareOp, allowGuestAppend bool) error {
	if strings.TrimSpace(op.OpID) == "" || len(op.OpID) > 96 {
		return fmt.Errorf("%w: opId required", ErrInvalidOperation)
	}
	now := time.Now().UnixMilli()
	nick := strings.TrimSpace(op.Actor.Nickname)
	if nick == "" {
		nick = "匿名笔友"
	}
	if len([]rune(nick)) > 16 {
		nick = string([]rune(nick)[:16])
	}
	clientID := strings.TrimSpace(op.Actor.ClientID)
	if len(clientID) > 48 {
		clientID = clientID[:48]
	}
	inkColor := strings.TrimSpace(op.Actor.InkColor)
	if !isSafeStampColor(inkColor) {
		inkColor = "#23408f"
	}

	switch op.Type {
	case "toggle_todo":
		for i := range sheet.Blocks {
			b := &sheet.Blocks[i]
			if b.ID == op.BlockID && b.Type == "todo" {
				next := true
				if op.Checked != nil {
					next = *op.Checked
				} else if b.Checked != nil {
					next = !*b.Checked
				}
				b.Checked = &next
				if next {
					b.CheckedBy = &CheckedBy{
						Nickname: nick,
						InkColor: inkColor,
						At:       now,
					}
				} else {
					b.CheckedBy = nil
				}
				sheet.UpdatedAt = now
				return nil
			}
		}
		return ErrBlockNotFound

	case "add_stamp":
		if op.Stamp == nil {
			return fmt.Errorf("%w: stamp required", ErrInvalidOperation)
		}
		cleanImg := sanitizeStampImageDataUrl(op.Stamp.ImageDataUrl)
		labelRunes := []rune(strings.TrimSpace(op.Stamp.Label))
		if len(labelRunes) == 0 && cleanImg == "" {
			return fmt.Errorf("%w: stamp label or image required", ErrInvalidOperation)
		}
		if len(labelRunes) > 10 {
			labelRunes = labelRunes[:10]
		}
		stampColor := strings.TrimSpace(op.Stamp.InkColor)
		if !isSafeStampColor(stampColor) {
			stampColor = inkColor
		}
		stamp := StampMark{
			ID:           op.Stamp.ID,
			Label:        string(labelRunes),
			By:           nick,
			ByClientID:   clientID,
			InkColor:     stampColor,
			ImageDataUrl: cleanImg,
			SeedOffset:   op.Stamp.SeedOffset,
			At:           now,
		}
		if stamp.ID == "" {
			stamp.ID = RandomHex(6)
		}
		for i := range sheet.Blocks {
			b := &sheet.Blocks[i]
			if b.ID == op.BlockID {
				if len(b.Stamps) >= 12 {
					b.Stamps = b.Stamps[1:]
				}
				b.Stamps = append(b.Stamps, stamp)
				sheet.UpdatedAt = now
				return nil
			}
		}
		return ErrBlockNotFound

	case "remove_stamp":
		for i := range sheet.Blocks {
			b := &sheet.Blocks[i]
			if b.ID == op.BlockID {
				filtered := b.Stamps[:0]
				for _, s := range b.Stamps {
					canDelete := op.IsOwner ||
						(clientID != "" && s.ByClientID != "" && s.ByClientID == clientID) ||
						(s.ByClientID == "" && s.By == nick)
					if s.ID == op.StampID && canDelete {
						continue
					}
					filtered = append(filtered, s)
				}
				b.Stamps = filtered
				sheet.UpdatedAt = now
				return nil
			}
		}
		return ErrBlockNotFound

	case "append_todo":
		if !allowGuestAppend {
			return ErrGuestAppendDisabled
		}
		txt := strings.TrimSpace(op.TodoText)
		if txt == "" || len([]rune(txt)) > 200 {
			return fmt.Errorf("%w: invalid todoText", ErrInvalidOperation)
		}
		if len(sheet.Blocks) >= 120 {
			return fmt.Errorf("%w: sheet block limit reached", ErrInvalidOperation)
		}
		checked := false
		newID := op.BlockID
		if newID == "" {
			newID = "todo_" + RandomHex(5)
		}
		sheet.Blocks = append(sheet.Blocks, Block{
			ID:      newID,
			Type:    "todo",
			Checked: &checked,
			Spans: []Span{
				{Kind: "text", Text: txt},
			},
			Stamps: []StampMark{
				{
					ID:         "st_" + RandomHex(4),
					Label:      "+" + nick,
					By:         nick,
					ByClientID: clientID,
					InkColor:   inkColor,
					SeedOffset: int(now % 97),
					At:         now,
				},
			},
		})
		sheet.UpdatedAt = now
		return nil

	default:
		return fmt.Errorf("%w: unknown op type %q", ErrInvalidOperation, op.Type)
	}
}

func RandomHex(byteLen int) string {
	buf := make([]byte, byteLen)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}
