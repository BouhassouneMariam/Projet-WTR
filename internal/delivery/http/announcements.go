package http

import (
	"context"
	"errors"
	"net/http"

	"github.com/TheaCOLINOT/go-project/internal/delivery/http/dto"
	"github.com/TheaCOLINOT/go-project/internal/domain/announcement"
	"github.com/TheaCOLINOT/go-project/internal/domain/user"
)

type announcementUseCases interface {
	Create(ctx context.Context, authorID, title, content string) (announcement.Announcement, error)
	Latest(ctx context.Context) ([]announcement.Announcement, error)
}

type announcementRoutes struct {
	service announcementUseCases
	hub     *StreamHub
}

func AnnouncementRoutes(service announcementUseCases, hub *StreamHub) Module {
	return announcementRoutes{service: service, hub: hub}
}

func (h announcementRoutes) register(mux *http.ServeMux, auth authUseCases) {
	mux.Handle("GET /api/announcements", authenticated(auth, h.latest))
	mux.Handle("POST /api/admin/announcements", adminOnly(auth, h.create))
}

func (h announcementRoutes) latest(w http.ResponseWriter, r *http.Request, _ user.User) {
	items, err := h.service.Latest(r.Context())
	if err != nil {
		writeServiceError(w, err)
		return
	}
	result := make([]dto.Announcement, 0, len(items))
	for _, item := range items {
		result = append(result, announcementDTO(item))
	}
	writeJSON(w, http.StatusOK, struct {
		Items []dto.Announcement `json:"items"`
	}{Items: result})
}

func (h announcementRoutes) create(w http.ResponseWriter, r *http.Request, admin user.User) {
	var input struct {
		Title   string `json:"title"`
		Content string `json:"content"`
	}
	if err := decodeJSON(w, r, &input); err != nil {
		writeError(w, http.StatusBadRequest, "invalid announcement body")
		return
	}
	item, err := h.service.Create(r.Context(), admin.ID, input.Title, input.Content)
	if err != nil {
		if errors.Is(err, announcement.ErrInvalid) {
			writeError(w, http.StatusUnprocessableEntity, err.Error())
			return
		}
		writeServiceError(w, err)
		return
	}

	result := announcementDTO(item)
	if err := h.hub.PublishAll(result); err != nil {
		writeError(w, http.StatusServiceUnavailable, "announcement saved but live delivery failed; reload announcements")
		return
	}
	writeJSON(w, http.StatusCreated, result)
}

func announcementDTO(item announcement.Announcement) dto.Announcement {
	return dto.Announcement{ID: item.ID, Title: item.Title, Content: item.Content, CreatedAt: item.CreatedAt}
}
