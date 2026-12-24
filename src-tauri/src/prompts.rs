//! What a running fetch, pull or push tells its window: progress lines, and
//! questions (an HTTPS user name or password) that wait for an answer.

use std::{
    collections::HashMap,
    sync::{Mutex, MutexGuard, PoisonError, mpsc},
};

use serde::Serialize;
use tauri::{Emitter, Manager, WebviewWindow};

use crate::git::branches::Watch;

#[derive(Debug, Clone, Serialize)]
struct Question {
    id: u64,
    prompt: String,
}

/// The questions waiting for their windows.
#[derive(Default)]
pub struct Prompts {
    waiting: Mutex<Waiting>,
}

#[derive(Default)]
struct Waiting {
    last_id: u64,
    senders: HashMap<u64, (String, mpsc::Sender<Option<String>>)>,
}

impl Prompts {
    fn add(&self, window: &str) -> (u64, mpsc::Receiver<Option<String>>) {
        let (sender, receiver) = mpsc::channel();
        let mut waiting = self.lock();
        waiting.last_id += 1;
        let id = waiting.last_id;
        waiting.senders.insert(id, (window.to_owned(), sender));
        (id, receiver)
    }

    pub fn reply(&self, id: u64, answer: Option<String>) {
        if let Some((_, sender)) = self.lock().senders.remove(&id) {
            let _ = sender.send(answer);
        }
    }

    /// Declines what a closed window can no longer answer.
    pub fn window_closed(&self, window: &str) {
        self.lock().senders.retain(|_, (owner, _)| owner != window);
    }

    fn lock(&self) -> MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Reports to `window`.
pub fn watch(window: &WebviewWindow) -> Watch {
    let progress = window.clone();
    let asking = window.clone();
    Watch {
        progress: Some(Box::new(move |line| {
            let _ = progress.emit_to(progress.label(), "git-progress", line);
        })),
        ask: Some(Box::new(move |prompt| {
            let prompts = asking.state::<Prompts>();
            let (id, answer) = prompts.add(asking.label());
            let question = Question {
                id,
                prompt: prompt.to_owned(),
            };
            if let Err(err) = asking.emit_to(asking.label(), "git-askpass", question) {
                log::warn!("cannot ask for a password: {err}");
                prompts.reply(id, None);
            }
            answer.recv().ok().flatten()
        })),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_answer_reaches_the_question_that_asked() {
        let prompts = Prompts::default();
        let (first, one) = prompts.add("a");
        let (second, two) = prompts.add("b");
        prompts.reply(second, Some("two".into()));
        prompts.reply(first, None);
        assert_eq!(one.recv().unwrap(), None);
        assert_eq!(two.recv().unwrap(), Some("two".into()));
    }

    #[test]
    fn closing_a_window_declines_its_questions() {
        let prompts = Prompts::default();
        let (_, answer) = prompts.add("a");
        prompts.window_closed("a");
        assert!(answer.recv().is_err());
    }
}
