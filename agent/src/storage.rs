use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;
use thiserror::Error;

pub const SCHEMA_VERSION: i64 = 2;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("sqlite error: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalIncidentRecord {
    pub fingerprint: String,
    pub incident_type: String,
    pub target: String,
    pub severity: String,
    pub status: String,
    pub first_seen_at: i64,
    pub last_seen_at: i64,
    pub event_count: i64,
    pub evidence_json: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncQueueItem {
    pub seq: i64,
    pub event_id: String,
    pub kind: String,
    pub priority: String,
    pub payload_json: String,
    pub attempts: i64,
    pub created_at: i64,
}

pub struct LocalDatabase {
    conn: Connection,
    max_samples: usize,
    max_logs: usize,
}

impl LocalDatabase {
    pub fn open(path: &Path, max_samples: usize, max_logs: usize) -> Result<Self, StorageError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        let db = Self {
            conn,
            max_samples: max_samples.max(10),
            max_logs: max_logs.max(50),
        };
        db.migrate()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<(), StorageError> {
        self.conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_metadata (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS machine_inventory (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                hostname TEXT NOT NULL,
                os_name TEXT NOT NULL,
                os_version TEXT NOT NULL,
                arch TEXT NOT NULL,
                cpu_cores INTEGER NOT NULL,
                total_memory_bytes INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS telemetry_samples (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                sample_id TEXT NOT NULL UNIQUE,
                cpu_percent REAL NOT NULL,
                memory_percent REAL NOT NULL,
                payload_json TEXT NOT NULL,
                sampled_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS telemetry_aggregates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                window_start INTEGER NOT NULL,
                window_end INTEGER NOT NULL,
                avg_cpu REAL NOT NULL,
                max_cpu REAL NOT NULL,
                avg_memory REAL NOT NULL,
                max_memory REAL NOT NULL,
                sample_count INTEGER NOT NULL,
                synced INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS applications (
                app_id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                check_type TEXT NOT NULL,
                target TEXT NOT NULL,
                interval_secs INTEGER NOT NULL DEFAULT 30,
                enabled INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS application_health (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                app_id TEXT NOT NULL,
                healthy INTEGER NOT NULL,
                latency_ms INTEGER NOT NULL,
                detail TEXT NOT NULL,
                checked_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS process_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                pid INTEGER NOT NULL,
                name TEXT NOT NULL,
                cpu_percent REAL NOT NULL,
                memory_bytes INTEGER NOT NULL,
                captured_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS service_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                service_name TEXT NOT NULL,
                state TEXT NOT NULL,
                startup_type TEXT NOT NULL,
                captured_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS incidents (
                fingerprint TEXT PRIMARY KEY,
                incident_type TEXT NOT NULL,
                target TEXT NOT NULL,
                severity TEXT NOT NULL,
                status TEXT NOT NULL,
                first_seen_at INTEGER NOT NULL,
                last_seen_at INTEGER NOT NULL,
                event_count INTEGER NOT NULL,
                evidence_json TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS incident_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                fingerprint TEXT NOT NULL,
                event_type TEXT NOT NULL,
                detail TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS diagnostic_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                level TEXT NOT NULL,
                component TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS recovery_capabilities (
                capability_id TEXT PRIMARY KEY,
                os_family TEXT NOT NULL,
                target_type TEXT NOT NULL,
                timeout_secs INTEGER NOT NULL,
                requires_approval INTEGER NOT NULL DEFAULT 1
            );
            CREATE TABLE IF NOT EXISTS recovery_commands (
                command_id TEXT PRIMARY KEY,
                incident_id TEXT NOT NULL,
                action TEXT NOT NULL,
                target TEXT NOT NULL,
                status TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                received_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS recovery_executions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                command_id TEXT NOT NULL,
                outcome TEXT NOT NULL,
                detail TEXT NOT NULL,
                executed_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS verification_results (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                command_id TEXT NOT NULL,
                outcome TEXT NOT NULL,
                samples_json TEXT NOT NULL,
                checked_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_queue (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT NOT NULL UNIQUE,
                kind TEXT NOT NULL,
                priority TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                next_retry_at INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sync_checkpoints (
                stream TEXT PRIMARY KEY,
                last_synced_seq INTEGER NOT NULL,
                last_synced_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS monitoring_profiles (
                profile_id TEXT PRIMARY KEY,
                version INTEGER NOT NULL,
                sampling_secs INTEGER NOT NULL,
                heartbeat_secs INTEGER NOT NULL,
                telemetry_sync_secs INTEGER NOT NULL,
                payload_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS configuration_versions (
                version INTEGER PRIMARY KEY,
                checksum TEXT NOT NULL,
                applied_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS agent_update_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                from_version TEXT NOT NULL,
                to_version TEXT NOT NULL,
                status TEXT NOT NULL,
                applied_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_samples_time ON telemetry_samples(sampled_at);
            CREATE INDEX IF NOT EXISTS idx_sync_priority ON sync_queue(priority, seq);
            CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status, severity);
            ",
        )?;

        self.conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
            params![SCHEMA_VERSION, epoch_secs()],
        )?;
        Ok(())
    }

    pub fn schema_version(&self) -> Result<i64, StorageError> {
        let v: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
            [],
            |r| r.get(0),
        )?;
        Ok(v)
    }

    pub fn record_telemetry_sample(
        &self,
        sample_id: &str,
        cpu_percent: f64,
        memory_percent: f64,
        payload_json: &str,
        sampled_at: i64,
    ) -> Result<(), StorageError> {
        self.conn.execute(
            "INSERT OR IGNORE INTO telemetry_samples (sample_id, cpu_percent, memory_percent, payload_json, sampled_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![sample_id, cpu_percent, memory_percent, payload_json, sampled_at],
        )?;
        self.conn.execute(
            "DELETE FROM telemetry_samples WHERE seq NOT IN (SELECT seq FROM telemetry_samples ORDER BY seq DESC LIMIT ?1)",
            params![self.max_samples as i64],
        )?;
        Ok(())
    }

    pub fn upsert_incident(&self, inc: &LocalIncidentRecord) -> Result<bool, StorageError> {
        let existing: Option<String> = self
            .conn
            .query_row(
                "SELECT status FROM incidents WHERE fingerprint = ?1",
                params![inc.fingerprint],
                |r| r.get(0),
            )
            .ok();

        let is_new_or_reopened = existing.as_deref() != Some("open");
        self.conn.execute(
            "INSERT INTO incidents (fingerprint, incident_type, target, severity, status, first_seen_at, last_seen_at, event_count, evidence_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(fingerprint) DO UPDATE SET
               severity = excluded.severity,
               status = excluded.status,
               last_seen_at = excluded.last_seen_at,
               event_count = incidents.event_count + 1,
               evidence_json = excluded.evidence_json",
            params![
                inc.fingerprint,
                inc.incident_type,
                inc.target,
                inc.severity,
                inc.status,
                inc.first_seen_at,
                inc.last_seen_at,
                inc.event_count,
                inc.evidence_json
            ],
        )?;
        Ok(is_new_or_reopened)
    }

    pub fn resolve_incident(&self, fingerprint: &str, now_secs: i64) -> Result<bool, StorageError> {
        let changed = self.conn.execute(
            "UPDATE incidents SET status = 'resolved', last_seen_at = ?2 WHERE fingerprint = ?1 AND status != 'resolved'",
            params![fingerprint, now_secs],
        )?;
        Ok(changed > 0)
    }

    pub fn enqueue_sync(
        &self,
        event_id: &str,
        kind: &str,
        priority: &str,
        payload_json: &str,
    ) -> Result<(), StorageError> {
        self.conn.execute(
            "INSERT OR IGNORE INTO sync_queue (event_id, kind, priority, payload_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![event_id, kind, priority, payload_json, epoch_secs()],
        )?;
        Ok(())
    }

    pub fn peek_sync_batch(&self, limit: usize) -> Result<Vec<SyncQueueItem>, StorageError> {
        let mut stmt = self.conn.prepare(
            "SELECT seq, event_id, kind, priority, payload_json, attempts, created_at
             FROM sync_queue
             ORDER BY CASE priority WHEN 'immediate' THEN 0 ELSE 1 END, seq ASC
             LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |r| {
            Ok(SyncQueueItem {
                seq: r.get(0)?,
                event_id: r.get(1)?,
                kind: r.get(2)?,
                priority: r.get(3)?,
                payload_json: r.get(4)?,
                attempts: r.get(5)?,
                created_at: r.get(6)?,
            })
        })?;
        let mut out = Vec::new();
        for item in rows {
            out.push(item?);
        }
        Ok(out)
    }

    pub fn ack_sync_seqs(&self, seqs: &[i64]) -> Result<(), StorageError> {
        for seq in seqs {
            self.conn
                .execute("DELETE FROM sync_queue WHERE seq = ?1", params![seq])?;
        }
        Ok(())
    }

    pub fn append_log(
        &self,
        level: &str,
        component: &str,
        message: &str,
    ) -> Result<(), StorageError> {
        self.conn.execute(
            "INSERT INTO diagnostic_logs (level, component, message, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![level, component, message, epoch_secs()],
        )?;
        self.conn.execute(
            "DELETE FROM diagnostic_logs WHERE id NOT IN (SELECT id FROM diagnostic_logs ORDER BY id DESC LIMIT ?1)",
            params![self.max_logs as i64],
        )?;
        Ok(())
    }
}

fn epoch_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn schema_migrates_and_enforces_bounded_retention_and_sync_priority() {
        let dir = std::env::temp_dir().join(format!("argus_storage_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let db = LocalDatabase::open(&dir.join("agent.db"), 10, 50).unwrap();
        assert_eq!(db.schema_version().unwrap(), SCHEMA_VERSION);

        for i in 0..15 {
            db.record_telemetry_sample(&format!("s-{i}"), 20.0, 40.0, "{}", 1000 + i)
                .unwrap();
        }
        let count: i64 = db
            .conn
            .query_row("SELECT COUNT(*) FROM telemetry_samples", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 10);

        db.enqueue_sync("ev-routine", "telemetry_summary", "scheduled", "{}")
            .unwrap();
        db.enqueue_sync("ev-crit", "incident", "immediate", "{}")
            .unwrap();
        let batch = db.peek_sync_batch(5).unwrap();
        assert_eq!(batch.len(), 2);
        assert_eq!(batch[0].event_id, "ev-crit");
        db.ack_sync_seqs(&[batch[0].seq, batch[1].seq]).unwrap();
        assert!(db.peek_sync_batch(5).unwrap().is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
