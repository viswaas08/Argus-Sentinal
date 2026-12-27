use argus_shared::TelemetryReading;
use rusqlite::{params, Connection};
use std::path::Path;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum QueueError {
    #[error("sqlite error: {0}")]
    Sql(#[from] rusqlite::Error),
    #[error("json error: {0}")]
    Json(#[from] serde_json::Error),
}

pub struct AgentStore {
    conn: Connection,
    max_metrics: usize,
}

impl AgentStore {
    pub fn open(path: &Path, max_metrics: usize) -> Result<Self, QueueError> {
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS metrics_queue (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                reading_id TEXT NOT NULL UNIQUE,
                payload_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS executed_commands (
                command_id TEXT PRIMARY KEY,
                executed_at INTEGER NOT NULL
            );",
        )?;
        Ok(Self { conn, max_metrics })
    }

    pub fn enqueue_metric(&self, reading: &TelemetryReading) -> Result<(), QueueError> {
        let json = serde_json::to_string(reading)?;
        let now = chrono_epoch_secs();
        self.conn.execute(
            "INSERT OR IGNORE INTO metrics_queue (reading_id, payload_json, created_at) VALUES (?1, ?2, ?3)",
            params![reading.id, json, now],
        )?;
        let count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM metrics_queue", [], |r| r.get(0))?;
        if count as usize > self.max_metrics {
            let excess = (count as usize) - self.max_metrics;
            self.conn.execute(
                "DELETE FROM metrics_queue WHERE seq IN (SELECT seq FROM metrics_queue ORDER BY seq ASC LIMIT ?1)",
                params![excess as i64],
            )?;
        }
        Ok(())
    }

    pub fn peek_batch(&self, limit: usize) -> Result<Vec<(i64, TelemetryReading)>, QueueError> {
        let mut stmt = self
            .conn
            .prepare("SELECT seq, payload_json FROM metrics_queue ORDER BY seq ASC LIMIT ?1")?;
        let rows = stmt.query_map(params![limit as i64], |r| {
            let seq: i64 = r.get(0)?;
            let raw: String = r.get(1)?;
            Ok((seq, raw))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (seq, raw) = row?;
            out.push((seq, serde_json::from_str(&raw)?));
        }
        Ok(out)
    }

    pub fn delete_seqs(&self, seqs: &[i64]) -> Result<(), QueueError> {
        for seq in seqs {
            self.conn
                .execute("DELETE FROM metrics_queue WHERE seq = ?1", params![seq])?;
        }
        Ok(())
    }

    pub fn queue_len(&self) -> Result<usize, QueueError> {
        let c: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM metrics_queue", [], |r| r.get(0))?;
        Ok(c as usize)
    }

    /// Persists command ID before execution so duplicate/crashed commands never re-run.
    pub fn record_command_if_new(&self, command_id: &str) -> Result<bool, QueueError> {
        let changed = self.conn.execute(
            "INSERT OR IGNORE INTO executed_commands (command_id, executed_at) VALUES (?1, ?2)",
            params![command_id, chrono_epoch_secs()],
        )?;
        Ok(changed == 1)
    }
}

fn chrono_epoch_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_queue_drops_oldest_and_persists_command_idempotency() {
        let dir = std::env::temp_dir().join(format!("argus_q_test_{}", std::process::id()));
        let db = dir.join("queue.db");
        let store = AgentStore::open(&db, 2).unwrap();
        for i in 1..=3 {
            store
                .enqueue_metric(&TelemetryReading {
                    id: format!("r-{i}"),
                    at: "2026-12-25T00:00:00Z".into(),
                    cpu: 10.0,
                    memory: 20.0,
                    disks: vec![],
                    services: vec![],
                })
                .unwrap();
        }
        assert_eq!(store.queue_len().unwrap(), 2);
        let batch = store.peek_batch(10).unwrap();
        assert_eq!(batch[0].1.id, "r-2");
        assert_eq!(batch[1].1.id, "r-3");
        store.delete_seqs(&[batch[0].0]).unwrap();
        assert_eq!(store.queue_len().unwrap(), 1);

        assert!(store.record_command_if_new("cmd-1").unwrap());
        assert!(!store.record_command_if_new("cmd-1").unwrap());
        let _ = std::fs::remove_dir_all(dir);
    }
}
