//! What the embeddings client reaches and trusts: the system's certificates and nothing built in. Every server here is
//! on loopback and its certificate is made by the test; none is added to any store.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::sync::Arc;
use std::sync::mpsc::{Receiver, channel};
use std::thread;
use std::time::{Duration, Instant};

use coqui_aos::index::{Embedder, HttpEmbedder};
use rcgen::{BasicConstraints, CertificateParams, DnType, IsCa, Issuer, KeyPair};
use rustls::pki_types::PrivatePkcs8KeyDer;

/// A server of `/v1/embeddings` on `127.0.0.1` that answers one vector.
struct Server {
    address: SocketAddr,
    /// The certificate of the authority the server's own was made by, PEM; empty for a plain server.
    authority: String,
    /// For each connection, that a request arrived, or why it did not.
    seen: Receiver<Result<(), String>>,
}

fn answer(stream: &mut (impl Read + Write)) -> Result<(), String> {
    let mut request = Vec::new();
    let mut buffer = [0u8; 4096];
    // The request ends with the body's closing brace.
    while !request.ends_with(b"}") {
        let read = stream
            .read(&mut buffer)
            .map_err(|error| error.to_string())?;
        if read == 0 {
            return Err("closed before a request".into());
        }
        request.extend_from_slice(&buffer[..read]);
    }
    let body = r#"{"data":[{"index":0,"embedding":[1,2]}]}"#;
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
    .and_then(|()| stream.flush())
    .map_err(|error| error.to_string())
}

impl Server {
    fn plain() -> Self {
        Self::start(None, String::new())
    }

    fn tls() -> Self {
        let authority_key = KeyPair::generate().expect("key");
        let mut authority = CertificateParams::new(Vec::new()).expect("params");
        authority.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        authority
            .distinguished_name
            .push(DnType::CommonName, "Test authority");
        let authority_certificate = authority.self_signed(&authority_key).expect("authority");
        let issuer = Issuer::new(authority, authority_key);
        let key = KeyPair::generate().expect("key");
        let certificate = CertificateParams::new(vec!["127.0.0.1".to_owned()])
            .expect("params")
            .signed_by(&key, &issuer)
            .expect("certificate");
        // Newer rustls releases deprecate this provider; the test needs no more than it has.
        #[allow(deprecated, reason = "a loopback test server")]
        let provider = rustls::crypto::ring::default_provider();
        let config = rustls::ServerConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .expect("versions")
            .with_no_client_auth()
            .with_single_cert(
                vec![
                    certificate.der().clone(),
                    authority_certificate.der().clone(),
                ],
                PrivatePkcs8KeyDer::from(key.serialize_der()).into(),
            )
            .expect("server configuration");
        Self::start(Some(Arc::new(config)), authority_certificate.pem())
    }

    fn start(tls: Option<Arc<rustls::ServerConfig>>, authority: String) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
        let address = listener.local_addr().expect("address");
        let (sender, seen) = channel();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { return };
                let outcome = match &tls {
                    None => answer(&mut stream),
                    Some(config) => {
                        let connection =
                            rustls::ServerConnection::new(Arc::clone(config)).expect("connection");
                        let mut stream = rustls::StreamOwned::new(connection, stream);
                        let outcome = answer(&mut stream);
                        stream.conn.send_close_notify();
                        let _ = stream.flush();
                        outcome
                    }
                };
                if sender.send(outcome).is_err() {
                    return;
                }
            }
        });
        Self {
            address,
            authority,
            seen,
        }
    }

    fn base(&self) -> String {
        let scheme = if self.authority.is_empty() {
            "http"
        } else {
            "https"
        };
        format!("{scheme}://{}", self.address)
    }
}

fn embed(base: &str, timeout: Duration) -> Result<Vec<Vec<f32>>, coqui_aos::index::Error> {
    HttpEmbedder::new(base, "model")
        .with_timeout(timeout)
        .embed(&["text".to_owned()])
}

#[test]
fn a_plain_loopback_server_is_reached() {
    let server = Server::plain();
    let vectors = embed(&server.base(), Duration::from_secs(20)).expect("vectors");
    assert_eq!(vectors, vec![vec![1.0, 2.0]]);
}

#[test]
fn a_certificate_the_system_does_not_trust_is_refused() {
    let server = Server::tls();
    let error = embed(&server.base(), Duration::from_secs(20))
        .expect_err("the certificate is not trusted")
        .to_string();
    assert!(error.contains("invalid peer certificate"), "{error}");
    let outcome = server
        .seen
        .recv_timeout(Duration::from_secs(20))
        .expect("the server was reached");
    assert!(outcome.is_err(), "no request was sent");
}

#[test]
fn a_server_that_never_answers_the_handshake_ends_at_the_timeout() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let base = format!("https://{}", listener.local_addr().expect("address"));
    let started = Instant::now();
    embed(&base, Duration::from_millis(500)).expect_err("nothing answered");
    assert!(
        started.elapsed() < Duration::from_secs(10),
        "{:?}",
        started.elapsed()
    );
}

/// The system's certificates are what is trusted: a Unix system names them in `SSL_CERT_FILE`, so the server's
/// authority can be one of them for a single process. Elsewhere only the operating system's store says, and no test
/// adds to it.
#[cfg(all(unix, not(target_vendor = "apple"), not(target_os = "android")))]
#[test]
fn an_authority_among_the_systems_certificates_is_trusted() {
    const BASE: &str = "COQUI_AOS_TEST_TRUSTED_BASE";
    if let Ok(base) = std::env::var(BASE) {
        embed(&base, Duration::from_secs(20)).expect("vectors");
        return;
    }
    let server = Server::tls();
    let directory = tempfile::tempdir().expect("directory");
    let store = directory.path().join("roots.pem");
    std::fs::write(&store, &server.authority).expect("write");
    let status = std::process::Command::new(std::env::current_exe().expect("this test"))
        .args([
            "--exact",
            "an_authority_among_the_systems_certificates_is_trusted",
        ])
        .env(BASE, server.base())
        .env("SSL_CERT_FILE", &store)
        .env_remove("SSL_CERT_DIR")
        .status()
        .expect("run");
    assert!(status.success(), "the request in the child process failed");
}
