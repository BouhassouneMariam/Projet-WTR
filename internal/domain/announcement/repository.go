package announcement

import "context"

type Repository interface {
	Create(context.Context, string, Announcement) (Announcement, error)
	Latest(context.Context, int) ([]Announcement, error)
}
