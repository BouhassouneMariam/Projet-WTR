package announcement

import (
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"
)

var ErrInvalid = errors.New("invalid announcement")

type Announcement struct {
	ID        string
	Title     string
	Content   string
	CreatedAt time.Time
}

func (a Announcement) Validate() error {
	title := strings.TrimSpace(a.Title)
	content := strings.TrimSpace(a.Content)
	if !utf8.ValidString(title) || title == "" || strings.ContainsRune(title, 0) || utf8.RuneCountInString(title) > 120 {
		return fmt.Errorf("announcement title must contain 1 to 120 characters: %w", ErrInvalid)
	}
	if !utf8.ValidString(content) || content == "" || strings.ContainsRune(content, 0) || utf8.RuneCountInString(content) > 5000 {
		return fmt.Errorf("announcement content must contain 1 to 5000 characters: %w", ErrInvalid)
	}
	return nil
}
