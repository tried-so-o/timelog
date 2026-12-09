#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

fn data_dir() -> PathBuf {
    if let Some(home) = dirs::document_dir() {
        home
    } else if let Ok(home) = std::env::var("HOME") {
        PathBuf::from(home).join("Documents")
    } else if let Ok(profile) = std::env::var("USERPROFILE") {
        PathBuf::from(profile).join("Documents")
    } else {
        PathBuf::from(".")
    }
}

fn data_path() -> PathBuf { data_dir().join("timelog-data.json") }
fn settings_path() -> PathBuf { data_dir().join("timelog-settings.json") }
fn vault_path() -> PathBuf { data_dir().join("timelog-vault.enc") }
fn gmail_tokens_path() -> PathBuf { data_dir().join("timelog-gmail-tokens.json") }

#[tauri::command]
fn read_data() -> String {
    fs::read_to_string(data_path()).unwrap_or_else(|_| "[]".to_string())
}

#[tauri::command]
fn write_data(data: String) -> Result<(), String> {
    let path = data_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, data).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_data_path_cmd() -> String {
    data_path().to_string_lossy().to_string()
}

#[tauri::command]
fn read_settings() -> String {
    fs::read_to_string(settings_path()).unwrap_or_else(|_| "{}".to_string())
}

#[tauri::command]
fn write_settings(data: String) -> Result<(), String> {
    let path = settings_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(path, data).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_csv(path: String, content: String) -> Result<(), String> {
    fs::write(&path, content).map_err(|e| e.to_string())
}

#[tauri::command]
async fn claude_api(api_key: String, body: String) -> Result<String, String> {
    let client = reqwest::Client::new();
    let resp = client
        .post("https://api.anthropic.com/v1/messages")
        .header("Content-Type", "application/json")
        .header("x-api-key", &api_key)
        .header("anthropic-version", "2023-06-01")
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    resp.text().await.map_err(|e| e.to_string())
}

// ── Vault encryption (AES-256-GCM with PBKDF2 key derivation) ───────────────

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use sha2::Sha256;

const PBKDF2_ITERATIONS: u32 = 100_000;
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

fn derive_key(password: &str, salt: &[u8]) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, PBKDF2_ITERATIONS, &mut key);
    key
}

fn encrypt_data(password: &str, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let mut salt = [0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    let key = derive_key(password, &salt);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher.encrypt(nonce, plaintext).map_err(|e| e.to_string())?;
    let mut result = Vec::with_capacity(SALT_LEN + NONCE_LEN + ciphertext.len());
    result.extend_from_slice(&salt);
    result.extend_from_slice(&nonce_bytes);
    result.extend_from_slice(&ciphertext);
    Ok(result)
}

fn decrypt_data(password: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < SALT_LEN + NONCE_LEN + 16 {
        return Err("Invalid vault data".to_string());
    }
    let salt = &data[..SALT_LEN];
    let nonce_bytes = &data[SALT_LEN..SALT_LEN + NONCE_LEN];
    let ciphertext = &data[SALT_LEN + NONCE_LEN..];
    let key = derive_key(password, salt);
    let cipher = Aes256Gcm::new_from_slice(&key).map_err(|e| e.to_string())?;
    let nonce = Nonce::from_slice(nonce_bytes);
    cipher.decrypt(nonce, ciphertext).map_err(|_| "Wrong password or corrupted vault".to_string())
}

#[tauri::command]
fn vault_exists() -> bool { vault_path().exists() }

#[tauri::command]
fn read_vault(master_password: String) -> Result<String, String> {
    let data = fs::read(vault_path()).map_err(|e| e.to_string())?;
    let plaintext = decrypt_data(&master_password, &data)?;
    String::from_utf8(plaintext).map_err(|e| e.to_string())
}

#[tauri::command]
fn write_vault(master_password: String, data: String) -> Result<(), String> {
    let path = vault_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let encrypted = encrypt_data(&master_password, data.as_bytes())?;
    fs::write(path, encrypted).map_err(|e| e.to_string())
}

// ── Gmail OAuth2 & API ───────────────────────────────────────────────────────

use serde::{Deserialize, Serialize};
use tauri::Manager;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct GmailTokens {
    access_token: String,
    refresh_token: String,
    expires_at: u64,
}

struct AppState {
    gmail_tokens: Mutex<Option<GmailTokens>>,
}

fn load_gmail_tokens() -> Option<GmailTokens> {
    let raw = fs::read_to_string(gmail_tokens_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_gmail_tokens(tokens: &GmailTokens) -> Result<(), String> {
    let path = gmail_tokens_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string(tokens).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

/// Returns the OAuth2 URL the user must visit to authorize
#[tauri::command]
fn gmail_auth_url(client_id: String) -> String {
    let redirect = "http://127.0.0.1:8585";
    let scopes = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send";
    format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&access_type=offline&prompt=consent",
        urlencoding::encode(&client_id),
        urlencoding::encode(redirect),
        urlencoding::encode(scopes)
    )
}

/// Exchange the auth code for tokens
#[tauri::command]
async fn gmail_exchange_code(
    client_id: String,
    client_secret: String,
    code: String,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    let client = reqwest::Client::new();
    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("code", code.as_str()),
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("redirect_uri", "http://127.0.0.1:8585"),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;

    if let Some(err) = body.get("error") {
        return Err(format!("OAuth error: {}", err));
    }

    let access_token = body["access_token"].as_str().unwrap_or("").to_string();
    let refresh_token = body["refresh_token"].as_str().unwrap_or("").to_string();
    let expires_in = body["expires_in"].as_u64().unwrap_or(3600);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();

    let tokens = GmailTokens {
        access_token,
        refresh_token,
        expires_at: now + expires_in - 60,
    };

    save_gmail_tokens(&tokens)?;
    *state.gmail_tokens.lock().unwrap() = Some(tokens);

    Ok("connected".to_string())
}

/// Refresh expired access token
async fn refresh_access_token(tokens: &mut GmailTokens, client_id: &str, client_secret: &str) -> Result<(), String> {
    let client = reqwest::Client::new();
    let resp = client
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("refresh_token", tokens.refresh_token.as_str()),
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;

    if let Some(err) = body.get("error") {
        return Err(format!("Token refresh error: {}", err));
    }

    tokens.access_token = body["access_token"].as_str().unwrap_or("").to_string();
    let expires_in = body["expires_in"].as_u64().unwrap_or(3600);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    tokens.expires_at = now + expires_in - 60;

    save_gmail_tokens(tokens)?;
    Ok(())
}

/// Get a valid access token (refresh if needed)
async fn get_valid_token(state: &tauri::State<'_, AppState>, client_id: &str, client_secret: &str) -> Result<String, String> {
    let needs_refresh = {
        let lock = state.gmail_tokens.lock().unwrap();
        let tokens = lock.as_ref().ok_or("Gmail not connected")?;
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs();
        if now >= tokens.expires_at {
            true
        } else {
            return Ok(tokens.access_token.clone());
        }
    }; // lock dropped here

    if needs_refresh {
        // Extract tokens, refresh, then store back — no lock held across await
        let mut tokens_copy = {
            let lock = state.gmail_tokens.lock().unwrap();
            lock.as_ref().ok_or("Gmail not connected")?.clone()
        };
        refresh_access_token(&mut tokens_copy, client_id, client_secret).await?;
        let access = tokens_copy.access_token.clone();
        // Store refreshed tokens back
        let mut lock = state.gmail_tokens.lock().unwrap();
        *lock = Some(tokens_copy);
        Ok(access)
    } else {
        unreachable!()
    }
}

/// Check if Gmail is connected
#[tauri::command]
fn gmail_is_connected(state: tauri::State<'_, AppState>) -> bool {
    state.gmail_tokens.lock().unwrap().is_some()
}

/// Disconnect Gmail
#[tauri::command]
fn gmail_disconnect(state: tauri::State<'_, AppState>) -> Result<(), String> {
    *state.gmail_tokens.lock().unwrap() = None;
    let path = gmail_tokens_path();
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// List recent emails
#[tauri::command]
async fn gmail_list(
    client_id: String,
    client_secret: String,
    query: String,
    max_results: u32,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    let token = get_valid_token(&state, &client_id, &client_secret).await?;
    let client = reqwest::Client::new();

    let q = if query.is_empty() { "in:inbox".to_string() } else { query };
    let max = if max_results == 0 { 10 } else { max_results.min(20) };

    // Get message IDs
    let list_resp = client
        .get("https://gmail.googleapis.com/gmail/v1/users/me/messages")
        .header("Authorization", format!("Bearer {}", token))
        .query(&[("q", q.as_str()), ("maxResults", &max.to_string())])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    let list_body: serde_json::Value = list_resp.json().await.map_err(|e| e.to_string())?;

    let messages = list_body["messages"].as_array();
    if messages.is_none() || messages.unwrap().is_empty() {
        return Ok("[]".to_string());
    }

    // Fetch each message's metadata
    let mut results = Vec::new();
    for msg in messages.unwrap().iter().take(max as usize) {
        let id = msg["id"].as_str().unwrap_or("");
        let msg_resp = client
            .get(format!("https://gmail.googleapis.com/gmail/v1/users/me/messages/{}", id))
            .header("Authorization", format!("Bearer {}", token))
            .query(&[("format", "metadata"), ("metadataHeaders", "From"), ("metadataHeaders", "To"), ("metadataHeaders", "Subject"), ("metadataHeaders", "Date")])
            .send()
            .await
            .map_err(|e| e.to_string())?;

        let msg_body: serde_json::Value = msg_resp.json().await.map_err(|e| e.to_string())?;
        results.push(msg_body);
    }

    serde_json::to_string(&results).map_err(|e| e.to_string())
}

/// Read a single email (full body)
#[tauri::command]
async fn gmail_read(
    client_id: String,
    client_secret: String,
    message_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    let token = get_valid_token(&state, &client_id, &client_secret).await?;
    let client = reqwest::Client::new();

    let resp = client
        .get(format!("https://gmail.googleapis.com/gmail/v1/users/me/messages/{}", message_id))
        .header("Authorization", format!("Bearer {}", token))
        .query(&[("format", "full")])
        .send()
        .await
        .map_err(|e| e.to_string())?;

    resp.text().await.map_err(|e| e.to_string())
}

/// Send an email
#[tauri::command]
async fn gmail_send(
    client_id: String,
    client_secret: String,
    to: String,
    subject: String,
    body_text: String,
    reply_to_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    let token = get_valid_token(&state, &client_id, &client_secret).await?;
    let client = reqwest::Client::new();

    // Build RFC 2822 message
    let mut raw_msg = format!("To: {}\r\nSubject: {}\r\nContent-Type: text/plain; charset=utf-8\r\n", to, subject);
    if !reply_to_id.is_empty() {
        raw_msg.push_str(&format!("In-Reply-To: {}\r\nReferences: {}\r\n", reply_to_id, reply_to_id));
    }
    raw_msg.push_str(&format!("\r\n{}", body_text));

    // Base64url encode
    use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
    let encoded = URL_SAFE_NO_PAD.encode(raw_msg.as_bytes());

    let send_body = serde_json::json!({ "raw": encoded });

    let resp = client
        .post("https://gmail.googleapis.com/gmail/v1/users/me/messages/send")
        .header("Authorization", format!("Bearer {}", token))
        .header("Content-Type", "application/json")
        .body(send_body.to_string())
        .send()
        .await
        .map_err(|e| e.to_string())?;

    resp.text().await.map_err(|e| e.to_string())
}

/// Start a local OAuth callback listener (waits for Google redirect)
#[tauri::command]
async fn gmail_start_auth_listener(
    client_id: String,
    client_secret: String,
    app_handle: tauri::AppHandle,
) -> Result<String, String> {
    use std::io::{Read, Write};
    use std::net::TcpListener;

    let listener = TcpListener::bind("127.0.0.1:8585").map_err(|e| e.to_string())?;
    listener.set_nonblocking(false).map_err(|e| e.to_string())?;

    // Accept one connection (blocking in async context — runs on tokio thread)
    let (mut stream, _) = listener.accept().map_err(|e| e.to_string())?;

    let mut buf = [0u8; 4096];
    let n = stream.read(&mut buf).map_err(|e| e.to_string())?;
    let request = String::from_utf8_lossy(&buf[..n]).to_string();

    // Extract code from GET /callback?code=...
    let code = request
        .lines()
        .next()
        .and_then(|line| {
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 2 {
                let path = parts[1];
                if let Some(q) = path.strip_prefix("/?") {
                    for param in q.split('&') {
                        if let Some(val) = param.strip_prefix("code=") {
                            return Some(urlencoding::decode(val).unwrap_or_default().to_string());
                        }
                    }
                }
            }
            None
        });

    let response_html = if code.is_some() {
        "<html><body style='font-family:system-ui;text-align:center;padding:60px;'><h2>✓ Connected to Gmail</h2><p>You can close this tab and return to Timelog.</p></body></html>"
    } else {
        "<html><body style='font-family:system-ui;text-align:center;padding:60px;'><h2>✗ Authorization failed</h2><p>Please try again from Timelog.</p></body></html>"
    };

    let response = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        response_html.len(),
        response_html
    );
    stream.write_all(response.as_bytes()).ok();
    drop(stream);
    drop(listener);

    match code {
        Some(auth_code) => {
            // Exchange code for tokens
            let client = reqwest::Client::new();
            let resp = client
                .post("https://oauth2.googleapis.com/token")
                .form(&[
                    ("code", auth_code.as_str()),
                    ("client_id", client_id.as_str()),
                    ("client_secret", client_secret.as_str()),
                    ("redirect_uri", "http://127.0.0.1:8585"),
                    ("grant_type", "authorization_code"),
                ])
                .send()
                .await
                .map_err(|e| e.to_string())?;

            let body: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
            if let Some(err) = body.get("error") {
                return Err(format!("OAuth error: {}", err));
            }

            let access_token = body["access_token"].as_str().unwrap_or("").to_string();
            let refresh_token = body["refresh_token"].as_str().unwrap_or("").to_string();
            let expires_in = body["expires_in"].as_u64().unwrap_or(3600);
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs();

            let tokens = GmailTokens {
                access_token,
                refresh_token,
                expires_at: now + expires_in - 60,
            };
            save_gmail_tokens(&tokens)?;

            let state = app_handle.state::<AppState>();
            *state.gmail_tokens.lock().unwrap() = Some(tokens);

            Ok("connected".to_string())
        }
        None => Err("No authorization code received".to_string()),
    }
}

fn main() {
    // Load saved Gmail tokens on startup
    let saved_tokens = load_gmail_tokens();

    tauri::Builder::default()
        .manage(AppState {
            gmail_tokens: Mutex::new(saved_tokens),
        })
        .invoke_handler(tauri::generate_handler![
            read_data,
            write_data,
            get_data_path_cmd,
            read_settings,
            write_settings,
            save_csv,
            claude_api,
            vault_exists,
            read_vault,
            write_vault,
            gmail_auth_url,
            gmail_exchange_code,
            gmail_start_auth_listener,
            gmail_is_connected,
            gmail_disconnect,
            gmail_list,
            gmail_read,
            gmail_send,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
