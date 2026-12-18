package main

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/signal"
	"syscall"
	"time"

	"sta-backend/internal/auth"
	"sta-backend/internal/config"
	"sta-backend/internal/db"
	"sta-backend/internal/email"
	"sta-backend/internal/httpapi"
	"sta-backend/internal/notifications"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: slog.LevelInfo}))
	if err := run(logger); err != nil {
		logger.Error("notification worker stopped with error", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	if cfg.DatabaseURL == "" {
		return errors.New("STA_DATABASE_URL is required for the notification worker")
	}
	if cfg.SMTPHost == "" || cfg.SMTPFrom == "" {
		return errors.New("STA_SMTP_HOST and STA_SMTP_FROM are required for the notification worker")
	}
	fieldCipher, err := auth.NewFieldCipher(cfg.EmailEncryptionKey)
	if err != nil {
		return err
	}
	mailer, err := email.NewSMTPSender(email.SMTPConfig{
		Host: cfg.SMTPHost, Port: cfg.SMTPPort, Username: cfg.SMTPUsername,
		Password: cfg.SMTPPassword, From: cfg.SMTPFrom, UseTLS: cfg.SMTPUseTLS,
		AllowInsecure: cfg.SMTPAllowInsecure,
	})
	if err != nil {
		return err
	}
	startupContext, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	databasePool, err := db.OpenPostgres(startupContext, cfg.DatabaseURL, 8)
	cancel()
	if err != nil {
		return err
	}
	defer databasePool.Close()
	repository, err := notifications.NewPostgresRepository(databasePool, fieldCipher)
	if err != nil {
		return err
	}
	if len(os.Args) == 2 && os.Args[1] == "activation-bounce-alerts" {
		destination := auth.NormalizeEmail(os.Getenv("STA_ACTIVATION_BOUNCE_ALERT_EMAIL"))
		if destination == "" {
			return errors.New("STA_ACTIVATION_BOUNCE_ALERT_EMAIL is required")
		}
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		return repository.EnqueueActivationBounceAlerts(ctx, os.Stdin, destination)
	}
	discordBotToken := cfg.DiscordOAuthBot()
	repository.ConfigureDelivery(cfg.PublicBaseURL, discordBotToken != "")
	var discordDMWorker *notifications.DiscordDMWorker
	if discordBotToken != "" {
		sender, err := notifications.NewHTTPDiscordDMSender(discordBotToken)
		if err != nil {
			return err
		}
		discordDMWorker = &notifications.DiscordDMWorker{
			Store: repository, Sender: sender, Cipher: fieldCipher,
			BatchSize: 20, PollInterval: 2 * time.Second, Logger: logger,
		}
	} else {
		logger.Warn("no Discord bot token is configured; Discord DM notifications are disabled")
	}
	scheduler := &notifications.Scheduler{
		Pool: databasePool, Notifier: repository, Interval: 10 * time.Minute, Logger: logger,
	}
	worker := &notifications.EmailWorker{
		Store: repository, InquiryStore: repository, Notifier: repository, Cipher: fieldCipher, Sender: mailer,
		BatchSize: 20, PollInterval: 2 * time.Second, Logger: logger,
	}
	authStore, err := auth.NewPostgresStore(databasePool)
	if err != nil {
		return err
	}
	pendingAccountCleanup := &auth.PendingAccountCleanupWorker{
		Store: authStore, PollInterval: time.Hour, Logger: logger,
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() {
		if err := httpapi.RunWorkerHealth(ctx, os.Getenv("STA_WORKER_HEALTH_ADDR"), logger, databasePool.Ping); err != nil {
			logger.Warn("worker health server stopped", "error", err)
		}
	}()
	go func() {
		if err := pendingAccountCleanup.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
			logger.Warn("pending account cleanup worker stopped", "error", err)
		}
	}()
	go func() {
		if err := scheduler.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
			logger.Warn("notification scheduler stopped", "error", err)
		}
	}()
	if discordDMWorker != nil {
		go func() {
			if err := discordDMWorker.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
				logger.Warn("discord DM worker stopped", "error", err)
			}
		}()
	}
	if err := worker.Run(ctx); err != nil && !errors.Is(err, context.Canceled) {
		return err
	}
	return nil
}
