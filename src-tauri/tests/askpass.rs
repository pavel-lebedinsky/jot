//! Git asking Jot's own binary for a user name and password, end to end: a
//! web server that wants them, real `git`, and `jot` as `GIT_ASKPASS`, with
//! this test standing in for the running window.

use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    process::Command,
    sync::mpsc,
    thread,
};

fn listen() -> (TcpListener, u16) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    (listener, port)
}

#[test]
fn git_gets_the_user_name_and_password_from_jot() {
    // The server: asks for a login, and reports the one it is given.
    let (server, server_port) = listen();
    let (given, authorization) = mpsc::channel();
    thread::spawn(move || {
        for stream in server.incoming().flatten() {
            let mut lines = BufReader::new(&stream).lines().map_while(Result::ok);
            let login = lines
                .by_ref()
                .take_while(|line| !line.is_empty())
                .filter(|line| line.starts_with("Authorization:"))
                .last();
            let status = match login {
                Some(login) => {
                    let _ = given.send(login);
                    "403 Forbidden"
                }
                None => "401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"t\"",
            };
            let _ = write!(
                &stream,
                "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
            );
        }
    });

    // The window.
    let (window, window_port) = listen();
    thread::spawn(move || {
        for stream in window.incoming().flatten() {
            let mut question = String::new();
            BufReader::new(&stream).read_line(&mut question).unwrap();
            assert!(question.contains("\"token\":\"t0ken\""), "{question}");
            let answer = if question.contains("Username for") {
                "me"
            } else {
                "s3cret"
            };
            writeln!(&stream, "{{\"answer\":\"{answer}\"}}").unwrap();
        }
    });

    let dir = tempfile::tempdir().unwrap();
    let output = Command::new("git")
        .current_dir(dir.path())
        // No credential helper: nothing is read from or saved to a keychain.
        .args(["-c", "credential.helper=", "ls-remote"])
        .arg(format!("http://127.0.0.1:{server_port}/repo.git"))
        .env("GIT_ASKPASS", env!("CARGO_BIN_EXE_jot"))
        .env("JOT_ASKPASS", format!("{window_port}:t0ken"))
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("NO_PROXY", "127.0.0.1")
        .output()
        .unwrap();

    let login = authorization.try_recv().unwrap_or_else(|_| {
        panic!(
            "no login was sent: {}",
            String::from_utf8_lossy(&output.stderr)
        )
    });
    // base64 of "me:s3cret"
    assert_eq!(login, "Authorization: Basic bWU6czNjcmV0");
}
