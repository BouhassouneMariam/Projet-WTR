package http

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/TheaCOLINOT/go-project/internal/domain/announcement"
	"github.com/TheaCOLINOT/go-project/internal/domain/user"
)

type announcementServiceStub struct {
	items     []announcement.Announcement
	created   announcement.Announcement
	authorID  string
	createErr error
}

func (s *announcementServiceStub) Create(_ context.Context, authorID, title, content string) (announcement.Announcement, error) {
	s.authorID = authorID
	s.created = announcement.Announcement{ID: "announcement-id", Title: title, Content: content, CreatedAt: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)}
	return s.created, s.createErr
}

func (s *announcementServiceStub) Latest(context.Context) ([]announcement.Announcement, error) {
	return s.items, nil
}

func TestAnnouncementRoutesRequireAuthAndAdminForCreation(t *testing.T) {
	customer := user.User{ID: "customer-id", Role: user.RoleCustomer}
	admin := user.User{ID: "admin-id", Role: user.RoleAdmin}
	auth := streamAuthStub{"customer": customer, "admin": admin}
	service := &announcementServiceStub{items: []announcement.Announcement{
		{ID: "old", Title: "Dernière nouvelle", Content: "Bonjour"},
	}}
	hub := NewStreamHub()
	customerStream, unsubscribeCustomer := hub.subscribe(customer.ID)
	defer unsubscribeCustomer()
	adminStream, unsubscribeAdmin := hub.subscribe(admin.ID)
	defer unsubscribeAdmin()
	router := NewRouter(auth, nil, AnnouncementRoutes(service, hub))

	unauthenticated := httptest.NewRecorder()
	router.ServeHTTP(unauthenticated, httptest.NewRequest(http.MethodGet, "/api/announcements", nil))
	if unauthenticated.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET status = %d, want %d", unauthenticated.Code, http.StatusUnauthorized)
	}

	customerRequest := httptest.NewRequest(http.MethodGet, "/api/announcements", nil)
	customerRequest.Header.Set("Authorization", "Bearer customer")
	customerResponse := httptest.NewRecorder()
	router.ServeHTTP(customerResponse, customerRequest)
	if customerResponse.Code != http.StatusOK || !strings.Contains(customerResponse.Body.String(), "Dernière nouvelle") {
		t.Fatalf("customer GET = %d %s", customerResponse.Code, customerResponse.Body.String())
	}

	for _, tc := range []struct {
		name, token string
		want        int
	}{
		{name: "anonymous", want: http.StatusUnauthorized},
		{name: "customer", token: "customer", want: http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, "/api/admin/announcements", strings.NewReader(`{"title":"News","content":"Update"}`))
			if tc.token != "" {
				request.Header.Set("Authorization", "Bearer "+tc.token)
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != tc.want {
				t.Fatalf("POST status = %d, want %d", response.Code, tc.want)
			}
		})
	}

	request := httptest.NewRequest(http.MethodPost, "/api/admin/announcements", strings.NewReader(`{"title":"News","content":"Update"}`))
	request.Header.Set("Authorization", "Bearer admin")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusCreated || service.authorID != admin.ID {
		t.Fatalf("admin POST = %d %s, author = %q", response.Code, response.Body.String(), service.authorID)
	}
	if !strings.Contains(response.Body.String(), `"id":"announcement-id"`) {
		t.Fatalf("POST response missing created announcement: %s", response.Body.String())
	}
	for name, stream := range map[string]chan []byte{"customer": customerStream, "admin": adminStream} {
		if event := string(<-stream); !strings.Contains(event, `"id":"announcement-id"`) {
			t.Errorf("%s stream received %q", name, event)
		}
	}
}

func TestAnnouncementCreationReportsValidationAndDeliveryFailures(t *testing.T) {
	auth := streamAuthStub{"admin": {ID: "admin-id", Role: user.RoleAdmin}}
	service := &announcementServiceStub{createErr: announcement.ErrInvalid}
	response := httptest.NewRecorder()
	router := NewRouter(auth, nil, AnnouncementRoutes(service, NewStreamHub()))
	request := httptest.NewRequest(http.MethodPost, "/api/admin/announcements", strings.NewReader(`{"title":"News","content":"Update"}`))
	request.Header.Set("Authorization", "Bearer admin")
	router.ServeHTTP(response, request)
	if response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("invalid announcement status = %d, want %d", response.Code, http.StatusUnprocessableEntity)
	}

	service.createErr = nil
	hub := NewStreamHub()
	full, unsubscribe := hub.subscribe("customer-id")
	defer unsubscribe()
	for len(full) < cap(full) {
		if err := hub.Publish("customer-id", map[string]string{"type": "existing"}); err != nil {
			t.Fatalf("fill stream: %v", err)
		}
	}
	response = httptest.NewRecorder()
	request = httptest.NewRequest(http.MethodPost, "/api/admin/announcements", strings.NewReader(`{"title":"News","content":"Update"}`))
	request.Header.Set("Authorization", "Bearer admin")
	NewRouter(auth, nil, AnnouncementRoutes(service, hub)).ServeHTTP(response, request)
	if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "announcement saved") {
		t.Fatalf("delivery failure response = %d %s", response.Code, response.Body.String())
	}
}

func TestAnnouncementCreateRejectsUnknownFields(t *testing.T) {
	auth := streamAuthStub{"admin": {ID: "admin-id", Role: user.RoleAdmin}}
	request := httptest.NewRequest(http.MethodPost, "/api/admin/announcements", strings.NewReader(`{"title":"News","content":"Update","author_id":"forged"}`))
	request.Header.Set("Authorization", "Bearer admin")
	response := httptest.NewRecorder()

	NewRouter(auth, nil, AnnouncementRoutes(&announcementServiceStub{}, NewStreamHub())).ServeHTTP(response, request)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("unknown field status = %d, want %d", response.Code, http.StatusBadRequest)
	}
}
