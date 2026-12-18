package discordmail

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/gorilla/websocket"
)

const gatewayURL = "wss://gateway.discord.gg/?v=10&encoding=json"

// gatewayOp is a Discord Gateway payload's top-level "op" field.
// https://discord.com/developers/docs/events/gateway#gateway-opcodes
const (
	opDispatch       = 0
	opHeartbeat      = 1
	opIdentify       = 2
	opUpdatePresence = 3
	opInvalidSession = 9
	opHello          = 10
	opHeartbeatACK   = 11
)

type gatewayPayload struct {
	Op int             `json:"op"`
	D  json.RawMessage `json:"d,omitempty"`
	S  *int            `json:"s,omitempty"`
	T  string          `json:"t,omitempty"`
}

// RunPresence publishes host resource usage in the bot's Discord activity.
// The Gateway connection is independent of the Discord interaction webhook.
// Reconnection backs off to avoid repeatedly sending IDENTIFY on failures.
func RunPresence(ctx context.Context, botToken string, logger *slog.Logger) {
	if logger == nil {
		logger = slog.Default()
	}
	const (
		baseBackoff = 5 * time.Second
		maxBackoff  = 5 * time.Minute
		// A connection that survives this long is treated as healthy and
		// resets the backoff back to baseBackoff, so a single blip doesn't
		// leave us stuck at the max delay for the rest of the process's life.
		healthyConnectionDuration = 2 * time.Minute
	)
	metrics := hostMetrics{next: 1}
	backoff := baseBackoff
	for {
		if ctx.Err() != nil {
			return
		}
		connectedAt := time.Now()
		if err := runPresenceOnce(ctx, botToken, logger, metrics.activity); err != nil && ctx.Err() == nil {
			logger.Warn("discord presence gateway disconnected, reconnecting", "error", err, "backoff", backoff)
		}
		if time.Since(connectedAt) >= healthyConnectionDuration {
			backoff = baseBackoff
		} else {
			backoff *= 2
			if backoff > maxBackoff {
				backoff = maxBackoff
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
	}
}

func runPresenceOnce(ctx context.Context, botToken string, logger *slog.Logger, activity func() string) error {
	conn, _, err := websocket.DefaultDialer.DialContext(ctx, gatewayURL, nil)
	if err != nil {
		return err
	}
	defer conn.Close()

	var hello struct {
		HeartbeatInterval int `json:"heartbeat_interval"`
	}
	var first gatewayPayload
	if err := conn.ReadJSON(&first); err != nil {
		return err
	}
	if first.Op != opHello {
		return fmt.Errorf("unexpected gateway opcode %d before HELLO", first.Op)
	}
	if err := json.Unmarshal(first.D, &hello); err != nil {
		return err
	}

	identify := gatewayPayload{Op: opIdentify}
	identify.D, _ = json.Marshal(map[string]any{
		"token":   botToken,
		"intents": 0,
		"properties": map[string]string{
			"os":      "linux",
			"browser": "sta-mail",
			"device":  "sta-mail",
		},
	})
	if err := conn.WriteJSON(identify); err != nil {
		return err
	}

	var ready gatewayPayload
	if err := conn.ReadJSON(&ready); err != nil {
		return fmt.Errorf("waiting for READY after identify: %w", err)
	}
	if ready.Op != opDispatch || ready.T != "READY" {
		return fmt.Errorf("expected READY dispatch after identify, got op=%d t=%q", ready.Op, ready.T)
	}
	logger.Info("discord presence gateway connected")

	interval := time.Duration(hello.HeartbeatInterval) * time.Millisecond
	if interval <= 0 {
		interval = 30 * time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	errCh := make(chan error, 1)
	go func() {
		for {
			var payload gatewayPayload
			if err := conn.ReadJSON(&payload); err != nil {
				errCh <- err
				return
			}
			if payload.Op == opInvalidSession {
				errCh <- errInvalidSession
				return
			}
			// Every other opcode/dispatch is intentionally ignored — see
			// RunPresence's doc comment.
		}
	}()

	statusTicker := time.NewTicker(20 * time.Second)
	defer statusTicker.Stop()
	lastActivity := ""
	updateActivity := func() error {
		current := activity()
		if current == lastActivity {
			return nil
		}
		if err := conn.WriteJSON(activityPayload(current)); err != nil {
			return err
		}
		lastActivity = current
		logger.Info("discord host activity updated", "activity", current)
		return nil
	}
	if err := updateActivity(); err != nil {
		return err
	}

	for {
		select {
		case <-ctx.Done():
			return nil
		case <-statusTicker.C:
			if err := updateActivity(); err != nil {
				return err
			}
		case err := <-errCh:
			return err
		case <-ticker.C:
			// Discord's heartbeat spec requires "d" to be present (the last
			// sequence number, or null if none) — gatewayPayload.D uses
			// `omitempty`, so leaving D unset here drops the "d" key
			// entirely instead of sending "d":null, which Discord rejects
			// with close code 4002 "Error while decoding payload". This
			// client never tracks the sequence number (every dispatch is
			// discarded unread by design), so null is always correct here.
			if err := conn.WriteJSON(gatewayPayload{Op: opHeartbeat, D: json.RawMessage("null")}); err != nil {
				return err
			}
		}
	}
}

var errInvalidSession = errors.New("gateway invalidated the session")

func activityPayload(activity string) gatewayPayload {
	body, _ := json.Marshal(map[string]any{
		"since":      nil,
		"activities": []map[string]any{{"name": activity, "type": 3}},
		"status":     "online",
		"afk":        false,
	})
	return gatewayPayload{Op: opUpdatePresence, D: body}
}
