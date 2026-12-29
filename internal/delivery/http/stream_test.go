package http

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	applicationauth "github.com/TheaCOLINOT/go-project/internal/application/auth"
	domainuser "github.com/TheaCOLINOT/go-project/internal/domain/user"
)

func TestAuthenticatedStreamsArePerConnectionAndCleanedUp(t *testing.T) {
	hub := NewStreamHub()
	auth := streamAuthStub{
		"customer-token": {ID: "customer-id", Email: "customer@example.test", Role: domainuser.RoleCustomer},
		"admin-token":    {ID: "admin-id", Email: "admin@example.test", Role: domainuser.RoleAdmin},
	}
	server := httptest.NewServer(NewRouter(auth, nil, StreamRoutes(hub)))
	defer server.Close()

	for _, token := range []string{"", "invalid-token"} {
		request, err := http.NewRequest(http.MethodGet, server.URL+"/api/events", nil)
		if err != nil {
			t.Fatalf("create unauthenticated request: %v", err)
		}
		if token != "" {
			request.Header.Set("Authorization", "Bearer "+token)
		}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatalf("GET without valid credentials: %v", err)
		}
		response.Body.Close()
		if response.StatusCode != http.StatusUnauthorized {
			t.Fatalf("unauthenticated status = %d, want %d", response.StatusCode, http.StatusUnauthorized)
		}
	}

	firstTab := openTestStream(t, server.URL, "customer-token")
	defer firstTab.close()
	secondTab := openTestStream(t, server.URL, "customer-token")
	defer secondTab.close()
	adminTab := openTestStream(t, server.URL, "admin-token")
	defer adminTab.close()

	for _, tab := range []*testStream{firstTab, secondTab, adminTab} {
		if got := tab.readFrame(t); !strings.Contains(got, "event: ready") {
			t.Fatalf("initial frame = %q, want ready event", got)
		}
	}

	if got := subscriberCount(hub, "customer-id"); got != 2 {
		t.Fatalf("customer streams = %d, want one per tab (2)", got)
	}
	if got := subscriberCount(hub, "admin-id"); got != 1 {
		t.Fatalf("admin streams = %d, want 1", got)
	}

	if err := hub.Publish("customer-id", map[string]string{"status": "shipping"}); err != nil {
		t.Fatalf("publish customer event: %v", err)
	}
	for _, tab := range []*testStream{firstTab, secondTab} {
		frame := tab.readFrame(t)
		if !strings.Contains(frame, `"status":"shipping"`) {
			t.Fatalf("customer event frame = %q", frame)
		}
	}
	if hasPendingEvent(hub, "admin-id") {
		t.Fatal("customer event was delivered to the admin stream")
	}

	firstTab.close()
	waitForSubscribers(t, hub, "customer-id", 1)
	if err := hub.Publish("customer-id", map[string]string{"status": "delivered"}); err != nil {
		t.Fatalf("publish after tab closed: %v", err)
	}
	if frame := secondTab.readFrame(t); !strings.Contains(frame, `"status":"delivered"`) {
		t.Fatalf("remaining tab event frame = %q", frame)
	}
}

func TestPublishReportsInvalidEventsAndSlowSubscribers(t *testing.T) {
	hub := NewStreamHub()
	if err := hub.Publish("", map[string]string{"status": "shipping"}); err == nil {
		t.Fatal("Publish with an empty user ID succeeded")
	}
	if err := hub.Publish("customer-id", make(chan int)); err == nil {
		t.Fatal("Publish with a non-JSON event succeeded")
	}

	full, unsubscribeFull := hub.subscribe("customer-id")
	defer unsubscribeFull()
	empty, unsubscribeEmpty := hub.subscribe("customer-id")
	defer unsubscribeEmpty()
	for i := 0; i < cap(full); i++ {
		if err := hub.Publish("customer-id", map[string]string{"status": "shipping"}); err != nil {
			t.Fatalf("publish %d: %v", i, err)
		}
		<-empty
	}
	if err := hub.Publish("customer-id", map[string]string{"status": "shipping"}); !errors.Is(err, ErrStreamBackpressure) {
		t.Fatalf("full subscriber queue error = %v, want %v", err, ErrStreamBackpressure)
	}
	if len(empty) != 0 {
		t.Fatal("event was partially published when another subscriber was full")
	}
}

func TestPublishAllBroadcastsToEveryUserAndDoesNotPartiallyPublish(t *testing.T) {
	hub := NewStreamHub()
	customer, unsubscribeCustomer := hub.subscribe("customer")
	defer unsubscribeCustomer()
	admin, unsubscribeAdmin := hub.subscribe("admin")
	defer unsubscribeAdmin()

	event := map[string]string{"type": "announcement"}
	if err := hub.PublishAll(event); err != nil {
		t.Fatalf("broadcast announcement: %v", err)
	}
	for name, subscriber := range map[string]chan []byte{"customer": customer, "admin": admin} {
		if got := string(<-subscriber); !strings.Contains(got, `"type":"announcement"`) {
			t.Errorf("%s event = %q", name, got)
		}
	}

	for i := 0; i < cap(customer); i++ {
		if err := hub.Publish("customer", event); err != nil {
			t.Fatalf("fill customer stream: %v", err)
		}
	}
	if err := hub.PublishAll(event); !errors.Is(err, ErrStreamBackpressure) {
		t.Fatalf("broadcast error = %v, want %v", err, ErrStreamBackpressure)
	}
	if len(admin) != 0 {
		t.Fatal("event was partially published to another user")
	}
}

type streamAuthStub map[string]domainuser.User

func (s streamAuthStub) Register(context.Context, string, string) (domainuser.User, error) {
	return domainuser.User{}, nil
}

func (s streamAuthStub) Login(context.Context, string, string) (domainuser.User, string, error) {
	return domainuser.User{}, "", nil
}

func (s streamAuthStub) Authenticate(_ context.Context, token string) (domainuser.User, error) {
	account, ok := s[token]
	if !ok {
		return domainuser.User{}, applicationauth.ErrInvalidToken
	}
	return account, nil
}

func (s streamAuthStub) Logout(context.Context, string) error { return nil }

type testStream struct {
	cancel context.CancelFunc
	body   io.ReadCloser
	reader *bufio.Reader
}

func openTestStream(t *testing.T, serverURL, token string) *testStream {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, serverURL+"/api/events", nil)
	if err != nil {
		cancel()
		t.Fatalf("create stream request: %v", err)
	}
	request.Header.Set("Authorization", "Bearer "+token)
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		cancel()
		t.Fatalf("open stream: %v", err)
	}
	if response.StatusCode != http.StatusOK {
		response.Body.Close()
		cancel()
		t.Fatalf("stream status = %d, want %d", response.StatusCode, http.StatusOK)
	}
	if got := response.Header.Get("Content-Type"); got != "text/event-stream; charset=utf-8" {
		response.Body.Close()
		cancel()
		t.Fatalf("Content-Type = %q, want event stream", got)
	}
	return &testStream{cancel: cancel, body: response.Body, reader: bufio.NewReader(response.Body)}
}

func (s *testStream) readFrame(t *testing.T) string {
	t.Helper()
	var frame strings.Builder
	for {
		line, err := s.reader.ReadString('\n')
		if err != nil {
			t.Fatalf("read stream frame: %v", err)
		}
		if line == "\n" || line == "\r\n" {
			return frame.String()
		}
		frame.WriteString(line)
	}
}

func (s *testStream) close() {
	s.cancel()
	_ = s.body.Close()
}

func subscriberCount(hub *StreamHub, userID string) int {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	return len(hub.subscribers[userID])
}

func hasPendingEvent(hub *StreamHub, userID string) bool {
	hub.mu.Lock()
	defer hub.mu.Unlock()
	for subscriber := range hub.subscribers[userID] {
		return len(subscriber) > 0
	}
	return false
}

func waitForSubscribers(t *testing.T, hub *StreamHub, userID string, want int) {
	t.Helper()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		if subscriberCount(hub, userID) == want {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("subscriber count = %d, want %d", subscriberCount(hub, userID), want)
}
