//! Asking for HTTPS user names and passwords. Git runs the program named by
//! `GIT_ASKPASS` with its question as the only argument and reads the answer
//! from its output. That program is Jot itself ([`run_helper`]), which sends
//! the question to the running window over a connection to this machine only,
//! proving with a one-time token that the running operation started it.
//! Answers are never written anywhere; storing them is left to Git's own
//! credential helper.

use std::{
    io::{self, BufRead, BufReader, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

use serde::{Deserialize, Serialize};

/// Holds `port:token` while a fetch, pull or push runs.
pub const ENV: &str = "JOT_ASKPASS";

/// Asks the user; `None` if they decline.
pub type Ask = Box<dyn Fn(&str) -> Option<String> + Send>;

#[derive(Serialize, Deserialize)]
struct Question {
    token: String,
    prompt: String,
}

#[derive(Serialize, Deserialize)]
struct Answer {
    answer: Option<String>,
}

/// Listens for the helper's questions until dropped.
pub struct Server {
    address: String,
    stop: Arc<AtomicBool>,
    declined: Arc<AtomicBool>,
}

impl Server {
    pub fn start(ask: Ask) -> io::Result<Self> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
        listener.set_nonblocking(true)?;
        let mut random = [0; 16];
        getrandom::fill(&mut random).map_err(|err| io::Error::other(err.to_string()))?;
        let token: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
        let address = format!("{}:{token}", listener.local_addr()?.port());
        let stop = Arc::new(AtomicBool::new(false));
        let declined = Arc::new(AtomicBool::new(false));
        let (stopped, refused) = (Arc::clone(&stop), Arc::clone(&declined));
        thread::spawn(move || {
            while !stopped.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((stream, _)) => {
                        if let Err(err) = answer(stream, &token, &ask, &refused) {
                            log::warn!("cannot answer git's question: {err}");
                        }
                    }
                    Err(_) => thread::sleep(Duration::from_millis(30)),
                }
            }
        });
        Ok(Self {
            address,
            stop,
            declined,
        })
    }

    /// The value of [`ENV`].
    pub fn address(&self) -> &str {
        &self.address
    }

    /// Whether the user refused to answer a question.
    pub fn declined(&self) -> bool {
        self.declined.load(Ordering::SeqCst)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

fn answer(stream: TcpStream, token: &str, ask: &Ask, declined: &AtomicBool) -> io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line)?;
    let question: Question = serde_json::from_str(&line)?;
    if question.token != token {
        return Err(io::Error::other("wrong token"));
    }
    let answer = ask(&question.prompt);
    if answer.is_none() {
        declined.store(true, Ordering::SeqCst);
    }
    writeln!(&stream, "{}", serde_json::to_string(&Answer { answer })?)
}

/// Whether this process was started by Git to ask a question: the variable is
/// set and the only argument is one of Git's two questions (a hook that runs
/// `jot file` inherits the variable too).
pub fn is_question(args: &[String], address: Option<&str>) -> bool {
    address.is_some()
        && matches!(args, [_, prompt]
            if prompt.starts_with("Username for ") || prompt.starts_with("Password for "))
}

/// The helper's side: sends the question to `address` (`port:token`) and
/// returns the answer, `None` if the user declined.
pub fn request(address: &str, prompt: &str) -> io::Result<Option<String>> {
    let (port, token) = address
        .split_once(':')
        .ok_or_else(|| io::Error::other("bad address"))?;
    let port: u16 = port.parse().map_err(io::Error::other)?;
    let stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port))?;
    let question = Question {
        token: token.to_owned(),
        prompt: prompt.to_owned(),
    };
    writeln!(&stream, "{}", serde_json::to_string(&question)?)?;
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line)?;
    Ok(serde_json::from_str::<Answer>(&line)?.answer)
}

/// Runs as the helper; returns the exit code.
pub fn run_helper(address: &str, prompt: &str) -> i32 {
    match request(address, prompt) {
        Ok(Some(answer)) => {
            let mut out = io::stdout();
            i32::from(writeln!(out, "{answer}").is_err())
        }
        _ => 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_a_question_that_has_the_token() {
        let server = Server::start(Box::new(|prompt| {
            prompt.starts_with("Password").then(|| "s3cret".to_owned())
        }))
        .unwrap();

        let answer = request(server.address(), "Password for 'x': ").unwrap();
        assert_eq!(answer.as_deref(), Some("s3cret"));
        assert!(!server.declined());

        assert_eq!(
            request(server.address(), "Username for 'x': ").unwrap(),
            None
        );
        assert!(server.declined());
    }

    #[test]
    fn ignores_a_question_without_the_token() {
        let server = Server::start(Box::new(|_| panic!("must not ask"))).unwrap();
        let port = server.address().split(':').next().unwrap();
        assert!(request(&format!("{port}:guess"), "Password for 'x': ").is_err());
    }

    #[test]
    fn only_gits_questions_start_the_helper() {
        let args = |list: &[&str]| list.iter().map(|arg| arg.to_string()).collect::<Vec<_>>();
        assert!(is_question(
            &args(&["jot", "Password for 'h': "]),
            Some("1:t")
        ));
        assert!(!is_question(&args(&["jot", "notes.txt"]), Some("1:t")));
        assert!(!is_question(&args(&["jot", "Password for 'h': "]), None));
    }
}
