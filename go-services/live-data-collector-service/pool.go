package main

import (
	"context"
	"go-services/shared/db"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

// One pool per process, created on first use. Opening a fresh pool per request
// (the old behaviour) paid a TCP+TLS+auth handshake on every /observations call
// and let a burst of uploads (a day of queued journeys flushed on reconnect)
// open dozens of connections against the shared-core Cloud SQL instance, whose
// small connection limit is shared with the wait-times-api.
//
// Lazy rather than in main() so /health stays up without a database, and a
// mutex rather than sync.Once so a failed first connect is retried on the next
// request instead of being cached forever.
var (
	poolMu     sync.Mutex
	sharedPool *pgxpool.Pool
)

func getPool() (*pgxpool.Pool, error) {
	poolMu.Lock()
	defer poolMu.Unlock()
	if sharedPool != nil {
		return sharedPool, nil
	}
	// Not the request context: pgxpool keeps using this ctx in a background
	// goroutine to warm MinConns, and the pool outlives any single request.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	pool, err := db.NewCloudSQLConnection(ctx)
	if err != nil {
		return nil, err
	}
	sharedPool = pool
	return sharedPool, nil
}

func closePool() {
	poolMu.Lock()
	defer poolMu.Unlock()
	if sharedPool != nil {
		sharedPool.Close()
		sharedPool = nil
	}
}
