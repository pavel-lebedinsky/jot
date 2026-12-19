//! Talking to a running Jot from the command line, over a Unix socket in the
//! app's data folder.
//!
//! The `jot` binary doubles as a client: `jot file.txt` opens the file in
//! the running app instead of starting a second copy, and
//! `jot diff LEFT RIGHT` / `jot merge LOCAL BASE REMOTE MERGED` (for
//! `git difftool` / `git mergetool`) open a window for the comparison and
//! wait until the user finishes, exiting 0 when a merge was applied.
//!
//! Protocol: the client sends one JSON request line and reads one JSON
//! reply line.
//!
//! The transport is a Unix socket, so on Windows nothing sends or serves
//! requests yet and the `jot` command only opens files.
#![cfg_attr(not(unix), allow(dead_code))]

#[cfg(unix)]
use std::io::{BufRead, BufReader, Write};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        Mutex, MutexGuard,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
};

use serde::{Deserialize, Serialize};

/// The app identifier from tauri.conf.json; names the data folder.
pub const APP_IDENTIFIER: &str = "dev.jot.editor";
const SOCKET_FILE: &str = "jot.sock";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Request {
    /// Open files or folders (none: just bring Jot forward).
    Open {
        paths: Vec<PathBuf>,
    },
    Diff {
        left: PathBuf,
        right: PathBuf,
    },
    Merge {
        local: PathBuf,
        base: PathBuf,
        remote: PathBuf,
        merged: PathBuf,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reply {
    /// For a merge: the result was written. Otherwise: the request was handled.
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// A diff or merge shown in a window, as the frontend receives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ExternalRequest {
    Diff {
        id: u64,
        left: PathBuf,
        right: PathBuf,
    },
    Merge {
        id: u64,
        local: PathBuf,
        base: PathBuf,
        remote: PathBuf,
        merged: PathBuf,
    },
}

impl ExternalRequest {
    fn from_request(id: u64, request: Request) -> Option<Self> {
        match request {
            Request::Open { .. } => None,
            Request::Diff { left, right } => Some(Self::Diff { id, left, right }),
            Request::Merge {
                local,
                base,
                remote,
                merged,
            } => Some(Self::Merge {
                id,
                local,
                base,
                remote,
                merged,
            }),
        }
    }

    fn id(&self) -> u64 {
        match self {
            Self::Diff { id, .. } | Self::Merge { id, .. } => *id,
        }
    }
}

/// Diff and merge requests waiting for their window to finish them.
#[derive(Default)]
pub struct ExternalRequests {
    pending: Mutex<HashMap<String, Pending>>,
    next_id: AtomicU64,
}

struct Pending {
    request: ExternalRequest,
    reply: mpsc::Sender<Reply>,
    taken: bool,
}

impl ExternalRequests {
    /// Assigns `request` to the window labelled `label`; returns where its
    /// reply will arrive.
    pub fn assign(&self, label: &str, request: Request) -> Option<mpsc::Receiver<Reply>> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let request = ExternalRequest::from_request(id, request)?;
        let (reply, receiver) = mpsc::channel();
        self.lock().insert(
            label.to_owned(),
            Pending {
                request,
                reply,
                taken: false,
            },
        );
        Some(receiver)
    }

    /// The request for window `label`, handed out once.
    pub fn take(&self, label: &str) -> Option<ExternalRequest> {
        let mut pending = self.lock();
        let entry = pending.get_mut(label)?;
        if entry.taken {
            return None;
        }
        entry.taken = true;
        Some(entry.request.clone())
    }

    /// The window finished request `id`.
    pub fn finish(&self, label: &str, id: u64, ok: bool) {
        let mut pending = self.lock();
        if pending
            .get(label)
            .is_some_and(|entry| entry.request.id() == id)
            && let Some(entry) = pending.remove(label)
        {
            let _ = entry.reply.send(Reply { ok, message: None });
        }
    }

    /// Windows opened for requests still in progress.
    pub fn pending_labels(&self) -> Vec<String> {
        self.lock().keys().cloned().collect()
    }

    /// Whether window `label` was opened for a request still in progress.
    pub fn is_pending(&self, label: &str) -> bool {
        self.lock().contains_key(label)
    }

    /// The window went away without finishing: the request is cancelled.
    pub fn window_closed(&self, label: &str) {
        if let Some(entry) = self.lock().remove(label) {
            let _ = entry.reply.send(Reply {
                ok: false,
                message: Some("the window was closed".into()),
            });
        }
    }

    fn lock(&self) -> MutexGuard<'_, HashMap<String, Pending>> {
        self.pending
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Where the app keeps its data, as Tauri's `app_data_dir` computes it.
pub fn data_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    if cfg!(target_os = "macos") {
        Some(
            home?
                .join("Library/Application Support")
                .join(APP_IDENTIFIER),
        )
    } else if cfg!(windows) {
        Some(PathBuf::from(std::env::var_os("APPDATA")?).join(APP_IDENTIFIER))
    } else {
        let data = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| Some(home?.join(".local/share")))?;
        Some(data.join(APP_IDENTIFIER))
    }
}

pub fn socket_path(data_dir: &Path) -> PathBuf {
    data_dir.join(SOCKET_FILE)
}

/// Sends `request` and waits for the reply.
#[cfg(unix)]
pub fn send(socket: &Path, request: &Request) -> std::io::Result<Reply> {
    let stream = std::os::unix::net::UnixStream::connect(socket)?;
    let mut writer = stream.try_clone()?;
    let mut line = serde_json::to_string(request).map_err(std::io::Error::other)?;
    line.push('\n');
    writer.write_all(line.as_bytes())?;
    let mut reply = String::new();
    BufReader::new(stream).read_line(&mut reply)?;
    if reply.is_empty() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::UnexpectedEof,
            "Jot closed the connection",
        ));
    }
    serde_json::from_str(&reply).map_err(std::io::Error::other)
}

/// Accepts requests on `socket` for the life of the app. `handle` runs on a
/// thread per connection and may block until the request is finished.
#[cfg(unix)]
pub fn serve(
    socket: &Path,
    handle: impl Fn(Request) -> Reply + Send + Sync + 'static,
) -> std::io::Result<()> {
    use std::{os::unix::net::UnixListener, sync::Arc, thread};

    // A socket left behind by a crashed instance blocks binding; one that a
    // live instance answers on means we must not steal it.
    if socket.exists() {
        if std::os::unix::net::UnixStream::connect(socket).is_ok() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AddrInUse,
                "another Jot is already listening",
            ));
        }
        std::fs::remove_file(socket)?;
    }
    if let Some(dir) = socket.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let listener = UnixListener::bind(socket)?;
    let handle = Arc::new(handle);
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let handle = Arc::clone(&handle);
            thread::spawn(move || {
                let reply = read_request(&stream).map_or_else(
                    |err| Reply {
                        ok: false,
                        message: Some(format!("bad request: {err}")),
                    },
                    |request| handle(request),
                );
                if let Ok(mut line) = serde_json::to_string(&reply) {
                    line.push('\n');
                    let _ = (&stream).write_all(line.as_bytes());
                }
            });
        }
    });
    Ok(())
}

#[cfg(unix)]
fn read_request(stream: &std::os::unix::net::UnixStream) -> std::io::Result<Request> {
    let mut line = String::new();
    BufReader::new(stream).read_line(&mut line)?;
    serde_json::from_str(&line).map_err(std::io::Error::other)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifier_matches_tauri_config() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["identifier"], APP_IDENTIFIER);
    }

    #[test]
    fn requests_use_a_stable_json_shape() {
        let request = Request::Diff {
            left: "/a".into(),
            right: "/b".into(),
        };
        assert_eq!(
            serde_json::to_string(&request).unwrap(),
            r#"{"kind":"diff","left":"/a","right":"/b"}"#
        );
    }

    #[test]
    fn a_request_is_handed_to_its_window_once_and_replied_to() {
        let requests = ExternalRequests::default();
        let merge = Request::Merge {
            local: "/l".into(),
            base: "/b".into(),
            remote: "/r".into(),
            merged: "/m".into(),
        };
        let replies = requests.assign("w-1", merge).unwrap();

        let taken = requests.take("w-1").unwrap();
        assert!(matches!(taken, ExternalRequest::Merge { .. }));
        assert_eq!(requests.take("w-1"), None);
        assert_eq!(requests.take("w-2"), None);

        assert!(requests.is_pending("w-1"));
        requests.finish("w-1", taken.id() + 1, true); // wrong id: ignored
        assert!(replies.try_recv().is_err());
        requests.finish("w-1", taken.id(), true);
        assert_eq!(
            replies.recv().unwrap(),
            Reply {
                ok: true,
                message: None
            }
        );
    }

    #[test]
    fn closing_the_window_cancels_its_request() {
        let requests = ExternalRequests::default();
        let replies = requests
            .assign(
                "w-1",
                Request::Diff {
                    left: "/a".into(),
                    right: "/b".into(),
                },
            )
            .unwrap();
        requests.window_closed("w-1");
        assert!(!replies.recv().unwrap().ok);
    }

    #[test]
    fn open_requests_need_no_window() {
        let requests = ExternalRequests::default();
        assert!(
            requests
                .assign("w-1", Request::Open { paths: vec![] })
                .is_none()
        );
    }

    #[cfg(unix)]
    #[test]
    fn client_and_server_exchange_a_request() {
        let dir = tempfile::tempdir().unwrap();
        let socket = socket_path(dir.path());
        serve(&socket, |request| Reply {
            ok: matches!(request, Request::Open { .. }),
            message: Some("seen".into()),
        })
        .unwrap();

        let reply = send(
            &socket,
            &Request::Open {
                paths: vec!["/x".into()],
            },
        )
        .unwrap();
        assert_eq!(
            reply,
            Reply {
                ok: true,
                message: Some("seen".into())
            }
        );

        // A second server must not take over a live socket.
        assert!(
            serve(&socket, |_| Reply {
                ok: false,
                message: None
            })
            .is_err()
        );
    }

    #[cfg(unix)]
    #[test]
    fn a_stale_socket_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let socket = socket_path(dir.path());
        // A leftover file nobody answers on. (Not a briefly-opened listener:
        // a process forked by a parallel test could inherit it and answer.)
        std::fs::write(&socket, "").unwrap();
        assert!(socket.exists());
        serve(&socket, |_| Reply {
            ok: true,
            message: None,
        })
        .unwrap();
        assert!(send(&socket, &Request::Open { paths: vec![] }).unwrap().ok);
    }
}
