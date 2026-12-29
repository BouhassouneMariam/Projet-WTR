package announcement

import (
	"context"
	"strings"

	domain "github.com/TheaCOLINOT/go-project/internal/domain/announcement"
)

const latestLimit = 20

type Service struct{ announcements domain.Repository }

func New(announcements domain.Repository) *Service {
	return &Service{announcements: announcements}
}

func (s *Service) Create(ctx context.Context, authorID, title, content string) (domain.Announcement, error) {
	item := domain.Announcement{Title: strings.TrimSpace(title), Content: strings.TrimSpace(content)}
	if err := item.Validate(); err != nil {
		return domain.Announcement{}, err
	}
	return s.announcements.Create(ctx, authorID, item)
}

func (s *Service) Latest(ctx context.Context) ([]domain.Announcement, error) {
	return s.announcements.Latest(ctx, latestLimit)
}
