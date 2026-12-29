package http

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/TheaCOLINOT/go-project/internal/delivery/http/middleware"
)

var ErrStreamBackpressure = errors.New("event stream subscriber is too slow")

type StreamHub struct {
	mu          sync.Mutex
	subscribers map[string]map[chan []byte]struct{}
}

func NewStreamHub() *StreamHub {
	return &StreamHub{subscribers: make(map[string]map[chan []byte]struct{})}
}

// Publish sends a JSON event to each active stream for the given user.
func (h *StreamHub) Publish(userID string, event any) error {
	if userID == "" {
		return errors.New("event stream user ID is required")
	}
	data, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("marshal event stream message: %w", err)
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	for subscriber := range h.subscribers[userID] {
		if len(subscriber) == cap(subscriber) {
			return ErrStreamBackpressure
		}
	}
	for subscriber := range h.subscribers[userID] {
		subscriber <- data
	}
	return nil
}

// PublishAll sends an event to every active authenticated stream.
func (h *StreamHub) PublishAll(event any) error {
	data, err := json.Marshal(event)
	if err != nil {
		return fmt.Errorf("marshal event stream message: %w", err)
	}

	h.mu.Lock()
	defer h.mu.Unlock()
	for _, subscribers := range h.subscribers {
		for subscriber := range subscribers {
			if len(subscriber) == cap(subscriber) {
				return ErrStreamBackpressure
			}
		}
	}
	for _, subscribers := range h.subscribers {
		for subscriber := range subscribers {
			subscriber <- data
		}
	}
	return nil
}

func (h *StreamHub) subscribe(userID string) (chan []byte, func()) {
	channel := make(chan []byte, 16)
	h.mu.Lock()
	if h.subscribers[userID] == nil {
		h.subscribers[userID] = make(map[chan []byte]struct{})
	}
	h.subscribers[userID][channel] = struct{}{}
	h.mu.Unlock()

	return channel, func() {
		h.mu.Lock()
		delete(h.subscribers[userID], channel)
		if len(h.subscribers[userID]) == 0 {
			delete(h.subscribers, userID)
		}
		h.mu.Unlock()
	}
}

type streamRoutes struct{ hub *StreamHub }

// StreamRoutes registers the authenticated server-sent event endpoint.
func StreamRoutes(hub *StreamHub) Module {
	return streamRoutes{hub: hub}
}

func (h streamRoutes) register(mux *http.ServeMux, auth authUseCases) {
	mux.Handle("GET /api/events", middleware.RequireAuth(auth, http.HandlerFunc(h.serve)))
}

func (h streamRoutes) serve(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming is not supported")
		return
	}
	account, ok := middleware.UserFromContext(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}

	events, unsubscribe := h.hub.subscribe(account.ID)
	defer unsubscribe()

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	if _, err := fmt.Fprint(w, "event: ready\ndata: {}\n\n"); err != nil {
		return
	}
	flusher.Flush()

	keepalive := time.NewTicker(20 * time.Second)
	defer keepalive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-keepalive.C:
			if _, err := fmt.Fprint(w, ": keepalive\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case event := <-events:
			if _, err := fmt.Fprintf(w, "event: message\ndata: %s\n\n", event); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
