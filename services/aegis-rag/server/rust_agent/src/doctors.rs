use std::env;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum DoctorError {
    #[error("database error: {0}")]
    Db(#[from] rusqlite::Error),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("external Medicare doctors API error: {0}")]
    ExternalApi(String),
    #[error("appointment slot not found: {0}")]
    SlotNotFound(String),
    #[error("appointment slot already booked: {0}")]
    SlotAlreadyBooked(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppointmentSlot {
    pub slot_id: String,
    pub starts_at: String,
    pub ends_at: String,
    pub mode: String, /* "telehealth" | "in_person" */
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DoctorMatch {
    pub doctor_id: String,
    pub full_name: String,
    pub credentials: String,
    pub specialty: String,
    pub clinic_name: String,
    pub clinic_city: String,
    pub telehealth_available: bool,
    pub languages: Vec<String>,
    pub consultation_fee_usd: u32,
    pub rating: f32,
    pub available_slots: Vec<AppointmentSlot>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DoctorSearchParams {
    pub specialty: Option<String>,
    pub telehealth_only: Option<bool>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct BookAppointmentRequest {
    pub slot_id: String,
    pub session_id: String,
    #[serde(default)]
    pub patient_name: Option<String>,
    #[serde(default)]
    pub patient_contact: Option<String>,
    #[serde(default)]
    pub pre_visit_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BookAppointmentResponse {
    pub booking_status: String,
    pub slot_id: String,
    pub doctor_id: String,
    pub doctor_name: String,
    pub specialty: String,
    pub starts_at: String,
    pub mode: String,
    pub clinic_name: String,
    pub session_id: String,
}

#[derive(Clone)]
pub struct DoctorDirectory {
    db_path: PathBuf,
    external_api_url: Option<String>,
    external_api_key: Option<String>,
    client: reqwest::Client,
}

impl DoctorDirectory {
    pub fn from_env() -> Result<Self, DoctorError> {
        let db_path = PathBuf::from(
            env::var("AEGIS_DOCTORS_DB_PATH")
                .ok()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "./data/medicare_doctors.db".to_string()),
        );
        let external_api_url = env::var("MEDICARE_DOCTORS_API_URL")
            .ok()
            .map(|s| s.trim().trim_end_matches('/').to_string())
            .filter(|s| !s.is_empty());
        let external_api_key = env::var("MEDICARE_DOCTORS_API_KEY")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        Self::new(db_path, external_api_url, external_api_key)
    }

    pub fn new(
        db_path: PathBuf,
        external_api_url: Option<String>,
        external_api_key: Option<String>,
    ) -> Result<Self, DoctorError> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let dir = Self {
            db_path,
            external_api_url,
            external_api_key,
            client,
        };
        if dir.external_api_url.is_none() {
            dir.init_sqlite()?;
        }
        Ok(dir)
    }

    pub fn mode_name(&self) -> &'static str {
        if self.external_api_url.is_some() {
            "medicare-rest-adapter"
        } else {
            "local-sqlite-directory"
        }
    }

    fn open_conn(&self) -> Result<Connection, DoctorError> {
        if let Some(parent) = Path::new(&self.db_path).parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(&self.db_path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.busy_timeout(Duration::from_secs(5))?;
        Ok(conn)
    }

    fn init_sqlite(&self) -> Result<(), DoctorError> {
        let conn = self.open_conn()?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS doctors (
                doctor_id TEXT PRIMARY KEY,
                full_name TEXT NOT NULL,
                credentials TEXT NOT NULL,
                specialty TEXT NOT NULL,
                clinic_name TEXT NOT NULL,
                clinic_city TEXT NOT NULL,
                telehealth_available INTEGER NOT NULL,
                languages_csv TEXT NOT NULL,
                consultation_fee_usd INTEGER NOT NULL,
                rating REAL NOT NULL
            );
            CREATE TABLE IF NOT EXISTS appointment_slots (
                slot_id TEXT PRIMARY KEY,
                doctor_id TEXT NOT NULL,
                starts_at TEXT NOT NULL,
                ends_at TEXT NOT NULL,
                mode TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'available',
                booked_session_id TEXT,
                patient_name TEXT,
                patient_contact TEXT,
                patient_note TEXT,
                FOREIGN KEY(doctor_id) REFERENCES doctors(doctor_id)
            );
            CREATE INDEX IF NOT EXISTS idx_slots_doc_status ON appointment_slots(doctor_id, status);",
        )?;

        let count: i64 = conn.query_row("SELECT COUNT(*) FROM doctors", [], |r| r.get(0))?;
        if count == 0 {
            seed_starter_directory(&conn)?;
        }
        Ok(())
    }

    pub async fn find_available(
        &self,
        params_in: &DoctorSearchParams,
    ) -> Result<Vec<DoctorMatch>, DoctorError> {
        if let Some(base_url) = &self.external_api_url {
            let mut url = format!(
                "{}/doctors/available?limit={}",
                base_url,
                params_in.limit.unwrap_or(5).clamp(1, 25)
            );
            if let Some(spec) = &params_in.specialty {
                url.push_str("&specialty=");
                url.push_str(&url_encode_param(spec));
            }
            if params_in.telehealth_only == Some(true) {
                url.push_str("&telehealth=true");
            }
            let mut req = self.client.get(&url);
            if let Some(key) = &self.external_api_key {
                req = req.bearer_auth(key);
            }
            let resp = req
                .send()
                .await
                .map_err(|e| DoctorError::ExternalApi(e.without_url().to_string()))?;
            if !resp.status().is_success() {
                return Err(DoctorError::ExternalApi(format!(
                    "HTTP {} from Medicare doctors endpoint",
                    resp.status()
                )));
            }
            let list: Vec<DoctorMatch> = resp
                .json()
                .await
                .map_err(|e| DoctorError::ExternalApi(format!("invalid doctor JSON: {}", e)))?;
            return Ok(list);
        }

        self.find_available_sqlite(params_in)
    }

    pub fn find_available_sqlite(
        &self,
        params_in: &DoctorSearchParams,
    ) -> Result<Vec<DoctorMatch>, DoctorError> {
        let conn = self.open_conn()?;
        let limit = params_in.limit.unwrap_or(6).clamp(1, 25) as i64;
        let telehealth_flag = if params_in.telehealth_only == Some(true) {
            1i64
        } else {
            0i64
        };
        let spec_pattern = params_in
            .specialty
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| format!("%{}%", s));

        let mut stmt = conn.prepare(
            "SELECT d.doctor_id, d.full_name, d.credentials, d.specialty, d.clinic_name,
                    d.clinic_city, d.telehealth_available, d.languages_csv,
                    d.consultation_fee_usd, d.rating
             FROM doctors d
             WHERE (?1 IS NULL OR LOWER(d.specialty) LIKE LOWER(?1))
               AND (?2 = 0 OR d.telehealth_available = 1)
               AND EXISTS (
                   SELECT 1 FROM appointment_slots s
                   WHERE s.doctor_id = d.doctor_id
                     AND s.status = 'available'
                     AND (?2 = 0 OR s.mode = 'telehealth')
               )
             ORDER BY d.rating DESC, d.full_name ASC
             LIMIT ?3",
        )?;

        let doc_rows = stmt.query_map(params![spec_pattern, telehealth_flag, limit], |r| {
            let doc_id: String = r.get(0)?;
            let langs_csv: String = r.get(7)?;
            Ok(DoctorMatch {
                doctor_id: doc_id,
                full_name: r.get(1)?,
                credentials: r.get(2)?,
                specialty: r.get(3)?,
                clinic_name: r.get(4)?,
                clinic_city: r.get(5)?,
                telehealth_available: r.get::<_, i64>(6)? != 0,
                languages: langs_csv
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect(),
                consultation_fee_usd: r.get::<_, i64>(8)? as u32,
                rating: r.get(9)?,
                available_slots: Vec::new(),
            })
        })?;

        let mut results = Vec::new();
        let mut slot_stmt = conn.prepare(
            "SELECT slot_id, starts_at, ends_at, mode, status
             FROM appointment_slots
             WHERE doctor_id = ?1
               AND status = 'available'
               AND (?2 = 0 OR mode = 'telehealth')
             ORDER BY starts_at ASC
             LIMIT 4",
        )?;

        for doc_res in doc_rows {
            let mut doc = doc_res?;
            let slot_rows = slot_stmt.query_map(params![&doc.doctor_id, telehealth_flag], |sr| {
                Ok(AppointmentSlot {
                    slot_id: sr.get(0)?,
                    starts_at: sr.get(1)?,
                    ends_at: sr.get(2)?,
                    mode: sr.get(3)?,
                    status: sr.get(4)?,
                })
            })?;
            for s in slot_rows {
                doc.available_slots.push(s?);
            }
            if !doc.available_slots.is_empty() {
                results.push(doc);
            }
        }
        Ok(results)
    }

    pub async fn book_slot(
        &self,
        req: &BookAppointmentRequest,
    ) -> Result<BookAppointmentResponse, DoctorError> {
        if let Some(base_url) = &self.external_api_url {
            let url = format!("{}/appointments/book", base_url);
            let mut builder = self.client.post(&url).json(req);
            if let Some(key) = &self.external_api_key {
                builder = builder.bearer_auth(key);
            }
            let resp = builder
                .send()
                .await
                .map_err(|e| DoctorError::ExternalApi(e.without_url().to_string()))?;
            let code = resp.status().as_u16();
            if code == 404 {
                return Err(DoctorError::SlotNotFound(req.slot_id.clone()));
            }
            if code == 409 {
                return Err(DoctorError::SlotAlreadyBooked(req.slot_id.clone()));
            }
            if !resp.status().is_success() {
                return Err(DoctorError::ExternalApi(format!(
                    "HTTP {} from Medicare booking endpoint",
                    code
                )));
            }
            let parsed: BookAppointmentResponse = resp
                .json()
                .await
                .map_err(|e| DoctorError::ExternalApi(format!("invalid booking JSON: {}", e)))?;
            return Ok(parsed);
        }

        self.book_slot_sqlite(req)
    }

    pub fn book_slot_sqlite(
        &self,
        req: &BookAppointmentRequest,
    ) -> Result<BookAppointmentResponse, DoctorError> {
        let conn = self.open_conn()?;
        let changed = conn.execute(
            "UPDATE appointment_slots
             SET status = 'booked',
                 booked_session_id = ?1,
                 patient_name = ?2,
                 patient_contact = ?3,
                 patient_note = ?4
             WHERE slot_id = ?5 AND status = 'available'",
            params![
                req.session_id,
                req.patient_name.as_deref().unwrap_or(""),
                req.patient_contact.as_deref().unwrap_or(""),
                req.pre_visit_note.as_deref().unwrap_or(""),
                req.slot_id,
            ],
        )?;

        if changed == 0 {
            let existing: Option<String> = conn
                .query_row(
                    "SELECT status FROM appointment_slots WHERE slot_id = ?1",
                    params![req.slot_id],
                    |r| r.get(0),
                )
                .optional()?;
            return match existing {
                Some(_) => Err(DoctorError::SlotAlreadyBooked(req.slot_id.clone())),
                None => Err(DoctorError::SlotNotFound(req.slot_id.clone())),
            };
        }

        let resp = conn.query_row(
            "SELECT s.slot_id, d.doctor_id, d.full_name, d.specialty, s.starts_at, s.mode, d.clinic_name, s.booked_session_id
             FROM appointment_slots s
             JOIN doctors d ON d.doctor_id = s.doctor_id
             WHERE s.slot_id = ?1",
            params![req.slot_id],
            |r| {
                Ok(BookAppointmentResponse {
                    booking_status: "CONFIRMED".to_string(),
                    slot_id: r.get(0)?,
                    doctor_id: r.get(1)?,
                    doctor_name: r.get(2)?,
                    specialty: r.get(3)?,
                    starts_at: r.get(4)?,
                    mode: r.get(5)?,
                    clinic_name: r.get(6)?,
                    session_id: r.get::<_, Option<String>>(7)?.unwrap_or_default(),
                })
            },
        )?;
        Ok(resp)
    }
}

fn url_encode_param(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(char::from(b))
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn seed_starter_directory(conn: &Connection) -> Result<(), DoctorError> {
    struct SeedDoc<'a> {
        id: &'a str,
        name: &'a str,
        creds: &'a str,
        spec: &'a str,
        clinic: &'a str,
        city: &'a str,
        tele: i64,
        langs: &'a str,
        fee: i64,
        rating: f64,
    }

    const DOCS: &[SeedDoc] = &[
        SeedDoc {
            id: "doc_card_01",
            name: "Dr. Elena Rostova",
            creds: "MD, FACC",
            spec: "Cardiology",
            clinic: "Medicare Heart & Vascular Institute",
            city: "Boston, MA",
            tele: 1,
            langs: "English, Spanish",
            fee: 140,
            rating: 4.9,
        },
        SeedDoc {
            id: "doc_pulm_01",
            name: "Dr. Marcus Vance",
            creds: "MD, FCCP",
            spec: "Pulmonology",
            clinic: "Medicare Respiratory Center",
            city: "Chicago, IL",
            tele: 1,
            langs: "English",
            fee: 130,
            rating: 4.8,
        },
        SeedDoc {
            id: "doc_neuro_01",
            name: "Dr. Priya Nair",
            creds: "MD, FAAN",
            spec: "Neurology",
            clinic: "Medicare Neurosciences Clinic",
            city: "Seattle, WA",
            tele: 1,
            langs: "English, Hindi",
            fee: 150,
            rating: 4.9,
        },
        SeedDoc {
            id: "doc_gastro_01",
            name: "Dr. David Morales",
            creds: "MD, AGAF",
            spec: "Gastroenterology",
            clinic: "Medicare Digestive Health",
            city: "Austin, TX",
            tele: 1,
            langs: "English, Spanish",
            fee: 125,
            rating: 4.7,
        },
        SeedDoc {
            id: "doc_onc_01",
            name: "Dr. Claire Sterling",
            creds: "MD, FACS",
            spec: "Oncology / Breast Surgery",
            clinic: "Medicare Comprehensive Breast & Oncology Center",
            city: "New York, NY",
            tele: 1,
            langs: "English, French",
            fee: 165,
            rating: 4.9,
        },
        SeedDoc {
            id: "doc_endo_01",
            name: "Dr. Omar Farooq",
            creds: "MD, FACE",
            spec: "Endocrinology",
            clinic: "Medicare Metabolic & Diabetes Clinic",
            city: "Houston, TX",
            tele: 1,
            langs: "English, Arabic, Urdu",
            fee: 120,
            rating: 4.8,
        },
        SeedDoc {
            id: "doc_neph_01",
            name: "Dr. Hannah Kim",
            creds: "MD, FASN",
            spec: "Nephrology & Urology",
            clinic: "Medicare Renal & Urologic Care",
            city: "San Diego, CA",
            tele: 1,
            langs: "English, Korean",
            fee: 135,
            rating: 4.8,
        },
        SeedDoc {
            id: "doc_derm_01",
            name: "Dr. Lucas Bennett",
            creds: "MD, FAAD",
            spec: "Dermatology",
            clinic: "Medicare Skin Health Partners",
            city: "Denver, CO",
            tele: 1,
            langs: "English",
            fee: 110,
            rating: 4.7,
        },
        SeedDoc {
            id: "doc_obgyn_01",
            name: "Dr. Amara Okafor",
            creds: "MD, FACOG",
            spec: "Obstetrics & Gynecology",
            clinic: "Medicare Women's Health Pavilion",
            city: "Atlanta, GA",
            tele: 1,
            langs: "English",
            fee: 130,
            rating: 4.9,
        },
        SeedDoc {
            id: "doc_ortho_01",
            name: "Dr. Ryan Alvarez",
            creds: "MD, FAAOS",
            spec: "Orthopedics",
            clinic: "Medicare Spine & Joint Institute",
            city: "Phoenix, AZ",
            tele: 0,
            langs: "English, Spanish",
            fee: 140,
            rating: 4.8,
        },
        SeedDoc {
            id: "doc_psych_01",
            name: "Dr. Nadia Patel",
            creds: "MD, FAPA",
            spec: "Psychiatry",
            clinic: "Medicare Behavioral Wellness",
            city: "San Francisco, CA",
            tele: 1,
            langs: "English, Gujarati",
            fee: 135,
            rating: 4.9,
        },
        SeedDoc {
            id: "doc_id_01",
            name: "Dr. Samuel Cho",
            creds: "MD, FIDSA",
            spec: "Infectious Disease",
            clinic: "Medicare Clinical ID Center",
            city: "Philadelphia, PA",
            tele: 1,
            langs: "English",
            fee: 130,
            rating: 4.8,
        },
        SeedDoc {
            id: "doc_er_01",
            name: "Dr. Grace Holloway",
            creds: "MD, FACEP",
            spec: "Emergency Medicine",
            clinic: "Medicare 24/7 Urgent & Emergency Desk",
            city: "Nationwide On-Call",
            tele: 1,
            langs: "English",
            fee: 150,
            rating: 4.9,
        },
        SeedDoc {
            id: "doc_pcp_01",
            name: "Dr. Benjamin Carter",
            creds: "MD, FACP",
            spec: "Internal Medicine / Primary Care",
            clinic: "Medicare Primary Care Medical Group",
            city: "Boston, MA",
            tele: 1,
            langs: "English",
            fee: 90,
            rating: 4.8,
        },
        SeedDoc {
            id: "doc_pcp_02",
            name: "Dr. Sofia Rahman",
            creds: "MD, MPH",
            spec: "Internal Medicine / Primary Care",
            clinic: "Medicare Community Health Clinic",
            city: "Dallas, TX",
            tele: 1,
            langs: "English, Bengali",
            fee: 85,
            rating: 4.9,
        },
    ];

    for (d_idx, doc) in DOCS.iter().enumerate() {
        conn.execute(
            "INSERT INTO doctors (doctor_id, full_name, credentials, specialty, clinic_name,
                                  clinic_city, telehealth_available, languages_csv,
                                  consultation_fee_usd, rating)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                doc.id,
                doc.name,
                doc.creds,
                doc.spec,
                doc.clinic,
                doc.city,
                doc.tele,
                doc.langs,
                doc.fee,
                doc.rating,
            ],
        )?;

        for s_idx in 0..3 {
            let offset_hours = ((s_idx + 1) * 4 + (d_idx % 3)) as i64;
            let end_hours = offset_hours + 1;
            let mode = if doc.tele == 1 && s_idx % 2 == 0 {
                "telehealth"
            } else {
                "in_person"
            };
            let slot_id = format!("{}_slot_{}", doc.id, s_idx + 1);
            let start_mod = format!("+{} hours", offset_hours);
            let end_mod = format!("+{} hours", end_hours);
            conn.execute(
                "INSERT INTO appointment_slots (slot_id, doctor_id, starts_at, ends_at, mode, status)
                 VALUES (?1, ?2,
                         strftime('%Y-%m-%dT%H:00:00Z', 'now', ?3),
                         strftime('%Y-%m-%dT%H:00:00Z', 'now', ?4),
                         ?5, 'available')",
                params![slot_id, doc.id, start_mod, end_mod, mode],
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn temp_dir_inst() -> (PathBuf, DoctorDirectory) {
        let p = std::env::temp_dir().join(format!("aegis_doc_test_{}.db", Uuid::new_v4()));
        let dir = DoctorDirectory::new(p.clone(), None, None).expect("init temp doctors db");
        (p, dir)
    }

    #[test]
    fn finds_specialists_and_filters_telehealth() {
        let (p, dir) = temp_dir_inst();
        let card = dir
            .find_available_sqlite(&DoctorSearchParams {
                specialty: Some("Cardiology".into()),
                telehealth_only: Some(true),
                limit: Some(5),
            })
            .expect("query cardiology");
        assert_eq!(card.len(), 1);
        assert_eq!(card[0].specialty, "Cardiology");
        assert!(card[0]
            .available_slots
            .iter()
            .all(|s| s.mode == "telehealth"));

        let ortho_tele = dir
            .find_available_sqlite(&DoctorSearchParams {
                specialty: Some("Orthopedics".into()),
                telehealth_only: Some(true),
                limit: Some(5),
            })
            .expect("query ortho telehealth");
        assert!(ortho_tele.is_empty());

        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn atomic_slot_booking_prevents_double_booking() {
        let (p, dir) = temp_dir_inst();
        let docs = dir
            .find_available_sqlite(&DoctorSearchParams {
                specialty: Some("Endocrinology".into()),
                telehealth_only: None,
                limit: Some(2),
            })
            .expect("find endo");
        let slot_id = docs[0].available_slots[0].slot_id.clone();

        let booked = dir
            .book_slot_sqlite(&BookAppointmentRequest {
                slot_id: slot_id.clone(),
                session_id: "sess_test_1".into(),
                patient_name: Some("Jane Doe".into()),
                patient_contact: Some("jane@example.com".into()),
                pre_visit_note: Some("HbA1c 9.4% review".into()),
            })
            .expect("first booking succeeds");
        assert_eq!(booked.booking_status, "CONFIRMED");

        let second = dir.book_slot_sqlite(&BookAppointmentRequest {
            slot_id,
            session_id: "sess_test_2".into(),
            patient_name: None,
            patient_contact: None,
            pre_visit_note: None,
        });
        assert!(matches!(second, Err(DoctorError::SlotAlreadyBooked(_))));

        let _ = std::fs::remove_file(p);
    }
}
