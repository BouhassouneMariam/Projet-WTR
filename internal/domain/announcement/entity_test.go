package announcement

import (
	"strings"
	"testing"
)

func TestAnnouncementValidation(t *testing.T) {
	for _, tc := range []struct {
		name, title, content string
		valid                bool
	}{
		{name: "valid", title: "Information", content: "La boutique sera fermée demain.", valid: true},
		{name: "empty title", content: "Message"},
		{name: "empty content", title: "Information"},
		{name: "title too long", title: strings.Repeat("a", 121), content: "Message"},
		{name: "content too long", title: "Information", content: strings.Repeat("a", 5001)},
		{name: "invalid utf8", title: string([]byte{0xff}), content: "Message"},
		{name: "null byte", title: "Information", content: "a\x00b"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := (Announcement{Title: tc.title, Content: tc.content}).Validate()
			if tc.valid && err != nil {
				t.Fatalf("Validate() error = %v", err)
			}
			if !tc.valid && err == nil {
				t.Fatal("Validate() succeeded for invalid announcement")
			}
		})
	}
}
