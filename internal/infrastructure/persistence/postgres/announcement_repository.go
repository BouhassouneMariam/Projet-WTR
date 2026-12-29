package postgres

import (
	"context"
	"fmt"

	domain "github.com/TheaCOLINOT/go-project/internal/domain/announcement"
)

type AnnouncementRepository struct{ db DBTX }

func NewAnnouncementRepository(db DBTX) *AnnouncementRepository {
	return &AnnouncementRepository{db: db}
}

func (r *AnnouncementRepository) Create(ctx context.Context, authorID string, item domain.Announcement) (domain.Announcement, error) {
	err := r.db.QueryRowContext(ctx, `INSERT INTO announcements (author_id, title, content)
		VALUES ($1, $2, $3) RETURNING id, title, content, created_at`,
		authorID, item.Title, item.Content,
	).Scan(&item.ID, &item.Title, &item.Content, &item.CreatedAt)
	if err != nil {
		return domain.Announcement{}, fmt.Errorf("create announcement: %w", err)
	}
	return item, nil
}

func (r *AnnouncementRepository) Latest(ctx context.Context, limit int) ([]domain.Announcement, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id, title, content, created_at
		FROM announcements ORDER BY created_at DESC, id DESC LIMIT $1`, limit)
	if err != nil {
		return nil, fmt.Errorf("list announcements: %w", err)
	}
	defer rows.Close()

	result := []domain.Announcement{}
	for rows.Next() {
		var item domain.Announcement
		if err := rows.Scan(&item.ID, &item.Title, &item.Content, &item.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan announcement: %w", err)
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate announcements: %w", err)
	}
	return result, nil
}
