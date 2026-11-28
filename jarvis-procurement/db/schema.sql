-- =====================================================================
-- JARVIS PROCUREMENT AI — Esquema MySQL 8.x
-- Memoria comercial permanente + cola de tareas + auditoría inmutable.
-- Todas las cifras monetarias en DECIMAL (nunca FLOAT).
-- =====================================================================
SET NAMES utf8mb4;
SET time_zone = '+00:00';

CREATE TABLE IF NOT EXISTS admins (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email         VARCHAR(190) NOT NULL UNIQUE,
  display_name  VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  is_active     TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tokens para la API REST (integración ARUTNEV-GM PRO / OpenJarvis).
-- Se guarda solo el hash SHA-256 del token.
CREATE TABLE IF NOT EXISTS api_tokens (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  token_hash  CHAR(64) NOT NULL UNIQUE,
  scope       ENUM('read','read_write') NOT NULL DEFAULT 'read',
  is_active   TINYINT(1) NOT NULL DEFAULT 1,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_used_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Investigaciones de compra (una por producto/necesidad)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS research_projects (
  id                 INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title              VARCHAR(200) NOT NULL,
  product_query      VARCHAR(300) NOT NULL,          -- términos de búsqueda (EN)
  specs_text         TEXT NULL,                       -- especificaciones técnicas requeridas
  volumes_json       JSON NOT NULL,                   -- ej. [500, 1000, 3000]
  target_unit_price  DECIMAL(14,4) NULL,              -- precio objetivo (USD)
  max_unit_price     DECIMAL(14,4) NOT NULL,          -- LÍMITE: el agente nunca contraoferta por encima
  currency           CHAR(3) NOT NULL DEFAULT 'USD',
  incoterms_json     JSON NOT NULL,                   -- ej. ["FOB","EXW","CIF"]
  hs_code            VARCHAR(20) NULL,                -- NANDINA / SA
  unit_weight_kg     DECIMAL(12,4) NULL,
  unit_volume_cbm    DECIMAL(12,6) NULL,
  max_suppliers      SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  max_contacts       SMALLINT UNSIGNED NOT NULL DEFAULT 10,
  max_rounds         TINYINT UNSIGNED NOT NULL DEFAULT 3,
  request_samples    TINYINT(1) NOT NULL DEFAULT 1,
  customization_text TEXT NULL,                       -- logo, color, embalaje, etc.
  destination        VARCHAR(120) NOT NULL DEFAULT 'Santa Cruz de la Sierra, Bolivia',
  status             ENUM('draft','queued','searching','contacting','negotiating',
                          'waiting_human','ready_for_review','closed','cancelled')
                     NOT NULL DEFAULT 'draft',
  created_by         INT UNSIGNED NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_proj_admin FOREIGN KEY (created_by) REFERENCES admins(id),
  CONSTRAINT chk_prices CHECK (target_unit_price IS NULL OR target_unit_price <= max_unit_price),
  CONSTRAINT chk_suppliers CHECK (max_suppliers BETWEEN 1 AND 30),
  CONSTRAINT chk_rounds CHECK (max_rounds BETWEEN 1 AND 6)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Proveedores (memoria permanente, independiente del proyecto)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS suppliers (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  platform            VARCHAR(30) NOT NULL DEFAULT 'alibaba',
  external_id         VARCHAR(190) NOT NULL,          -- id/slug de la tienda en la plataforma
  name                VARCHAR(255) NOT NULL,
  company_url         VARCHAR(500) NULL,
  country             VARCHAR(60) NULL,
  province            VARCHAR(80) NULL,
  supplier_type       ENUM('manufacturer','trading_company','unknown') NOT NULL DEFAULT 'unknown',
  verified_flags_json JSON NULL,                      -- tal como lo muestra la plataforma (Verified, Trade Assurance…)
  years_on_platform   SMALLINT NULL,
  response_rate_pct   DECIMAL(5,2) NULL,
  rating              DECIMAL(3,2) NULL,
  contact_email       VARCHAR(190) NULL,              -- solo si el proveedor lo facilitó
  status              ENUM('active','discarded') NOT NULL DEFAULT 'active',
  discard_reason      VARCHAR(500) NULL,
  quality_notes       TEXT NULL,                      -- calidad observada (muestras, pedidos)
  data_source         VARCHAR(60) NOT NULL,           -- 'alibaba_browser', 'alibaba_api', 'manual'
  data_captured_at    DATETIME NOT NULL,
  first_seen_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_contact_at     DATETIME NULL,
  UNIQUE KEY uq_supplier (platform, external_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Proveedor dentro de una investigación
CREATE TABLE IF NOT EXISTS project_suppliers (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id          INT UNSIGNED NOT NULL,
  supplier_id         INT UNSIGNED NOT NULL,
  product_url         VARCHAR(700) NULL,
  product_title       VARCHAR(500) NULL,
  listed_price_min    DECIMAL(14,4) NULL,             -- precio publicado (referencial, NO cotización)
  listed_price_max    DECIMAL(14,4) NULL,
  listed_moq          INT UNSIGNED NULL,
  listed_moq_unit     VARCHAR(30) NULL,
  score               DECIMAL(5,2) NULL,
  score_breakdown_json JSON NULL,
  stage               ENUM('found','queued_contact','contacted','replied','negotiating',
                           'offer_final','stopped','discarded') NOT NULL DEFAULT 'found',
  rounds_done         TINYINT UNSIGNED NOT NULL DEFAULT 0,
  stop_reason         VARCHAR(60) NULL,
  admin_decision      ENUM('none','approved','rejected','renegotiate') NOT NULL DEFAULT 'none',
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_proj_sup (project_id, supplier_id),
  CONSTRAINT fk_ps_proj FOREIGN KEY (project_id) REFERENCES research_projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_ps_sup  FOREIGN KEY (supplier_id) REFERENCES suppliers(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Conversaciones y mensajes ORIGINALES (nunca se reescriben)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS conversations (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_supplier_id INT UNSIGNED NOT NULL,
  channel             ENUM('alibaba_message','alibaba_rfq','email','manual') NOT NULL,
  external_thread_id  VARCHAR(255) NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_conv (project_supplier_id, channel),
  CONSTRAINT fk_conv_ps FOREIGN KEY (project_supplier_id) REFERENCES project_suppliers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messages (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  conversation_id     INT UNSIGNED NOT NULL,
  direction           ENUM('out','in') NOT NULL,
  status              ENUM('draft','pending_approval','approved','sent','received','blocked','rejected')
                      NOT NULL,
  purpose             VARCHAR(40) NULL,               -- rfq_initial, negotiation_round, follow_up, samples…
  round_no            TINYINT UNSIGNED NULL,
  body_original       MEDIUMTEXT NOT NULL,            -- texto exacto enviado/recibido
  lang_original       VARCHAR(10) NULL,
  body_es             MEDIUMTEXT NULL,                -- traducción al español (asistida por IA)
  body_en             MEDIUMTEXT NULL,
  external_message_id VARCHAR(255) NULL,
  guardrail_report_json JSON NULL,
  risk_flags_json     JSON NULL,                      -- ej. cambio de cuenta bancaria, pide anticipo
  sent_at             DATETIME NULL,
  received_at         DATETIME NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ext_msg (conversation_id, external_message_id),
  CONSTRAINT fk_msg_conv FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attachments (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_supplier_id INT UNSIGNED NOT NULL,
  message_id          INT UNSIGNED NULL,
  kind                ENUM('photo','datasheet','certificate','quote','catalog','other') NOT NULL DEFAULT 'other',
  file_path           VARCHAR(500) NOT NULL,          -- relativo a STORAGE_DIR
  original_name       VARCHAR(255) NULL,
  mime_type           VARCHAR(100) NULL,
  sha256              CHAR(64) NOT NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_att_ps FOREIGN KEY (project_supplier_id) REFERENCES project_suppliers(id) ON DELETE CASCADE,
  CONSTRAINT fk_att_msg FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Cotizaciones: SOLO las obtenidas realmente (fuente = mensaje)
-- Una fila por (incoterm, tramo de volumen, ronda).
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotes (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_supplier_id INT UNSIGNED NOT NULL,
  source_message_id   INT UNSIGNED NULL,
  source              ENUM('extracted_ai','entered_admin') NOT NULL,
  verified_by_admin   TINYINT(1) NOT NULL DEFAULT 0,
  round_no            TINYINT UNSIGNED NOT NULL DEFAULT 0,
  incoterm            ENUM('FOB','EXW','CIF','CFR','DDP','DAP','FCA','UNKNOWN') NOT NULL DEFAULT 'UNKNOWN',
  port                VARCHAR(80) NULL,
  unit_price          DECIMAL(14,4) NOT NULL,
  currency            CHAR(3) NOT NULL DEFAULT 'USD',
  qty_from            INT UNSIGNED NULL,
  qty_to              INT UNSIGNED NULL,
  moq                 INT UNSIGNED NULL,
  lead_time_days      SMALLINT UNSIGNED NULL,
  sample_available    TINYINT(1) NULL,
  sample_cost         DECIMAL(14,4) NULL,
  certifications      VARCHAR(500) NULL,
  customization_notes TEXT NULL,
  packaging_notes     TEXT NULL,
  payment_terms_text  VARCHAR(500) NULL,              -- solo informativo; el agente NO acepta términos
  valid_until         DATE NULL,
  extraction_confidence DECIMAL(4,3) NULL,
  is_current          TINYINT(1) NOT NULL DEFAULT 1,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_q_ps (project_supplier_id, is_current),
  CONSTRAINT fk_q_ps FOREIGN KEY (project_supplier_id) REFERENCES project_suppliers(id) ON DELETE CASCADE,
  CONSTRAINT fk_q_msg FOREIGN KEY (source_message_id) REFERENCES messages(id) ON DELETE SET NULL,
  CONSTRAINT chk_q_price CHECK (unit_price > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS negotiation_rounds (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_supplier_id INT UNSIGNED NOT NULL,
  round_no            TINYINT UNSIGNED NOT NULL,
  decision            VARCHAR(40) NOT NULL,           -- counter, ask_tiers, stop_competitive, stop_max_rounds…
  counter_price       DECIMAL(14,4) NULL,
  best_price_before   DECIMAL(14,4) NULL,
  rationale           TEXT NULL,
  our_message_id      INT UNSIGNED NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_nr_ps FOREIGN KEY (project_supplier_id) REFERENCES project_suppliers(id) ON DELETE CASCADE,
  CONSTRAINT fk_nr_msg FOREIGN KEY (our_message_id) REFERENCES messages(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Parámetros de costo de importación con PROCEDENCIA (fuente + fecha)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cost_parameters (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  param_key    VARCHAR(80) NOT NULL,
  scope        VARCHAR(40) NOT NULL DEFAULT 'global',  -- 'global', 'hs:8516.79', 'project:12'
  value        DECIMAL(16,6) NOT NULL,
  unit         VARCHAR(30) NOT NULL,                   -- 'pct', 'usd', 'usd_per_cbm', 'usd_per_kg', 'bob_per_usd'
  kind         ENUM('confirmed','estimated') NOT NULL DEFAULT 'estimated',
  source       VARCHAR(300) NOT NULL,
  source_date  DATE NOT NULL,
  notes        VARCHAR(500) NULL,
  updated_by   INT UNSIGNED NULL,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_param (param_key, scope)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS import_cost_estimates (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id      INT UNSIGNED NOT NULL,
  quote_id        INT UNSIGNED NOT NULL,
  qty             INT UNSIGNED NOT NULL,
  lines_json      JSON NOT NULL,      -- [{concept, amount, status, source, source_date, formula}]
  total_landed    DECIMAL(16,4) NOT NULL,
  unit_landed     DECIMAL(16,4) NOT NULL,
  confirmed_share DECIMAL(5,4) NOT NULL,   -- % del total basado en datos confirmados
  currency        CHAR(3) NOT NULL DEFAULT 'USD',
  warnings_json   JSON NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ice (project_id, quote_id),
  CONSTRAINT fk_ice_p FOREIGN KEY (project_id) REFERENCES research_projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_ice_q FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Aprobaciones humanas (el agente nunca escribe aquí)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS approvals (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id          INT UNSIGNED NOT NULL,
  project_supplier_id INT UNSIGNED NOT NULL,
  quote_id            INT UNSIGNED NULL,
  decision            ENUM('approved','rejected','renegotiate') NOT NULL,
  notes               TEXT NULL,
  admin_id            INT UNSIGNED NOT NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ap_p  FOREIGN KEY (project_id) REFERENCES research_projects(id) ON DELETE CASCADE,
  CONSTRAINT fk_ap_ps FOREIGN KEY (project_supplier_id) REFERENCES project_suppliers(id) ON DELETE CASCADE,
  CONSTRAINT fk_ap_q  FOREIGN KEY (quote_id) REFERENCES quotes(id) ON DELETE SET NULL,
  CONSTRAINT fk_ap_a  FOREIGN KEY (admin_id) REFERENCES admins(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Resultados de compras reales (los registra el administrador tras comprar él mismo)
CREATE TABLE IF NOT EXISTS purchase_outcomes (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  supplier_id         INT UNSIGNED NOT NULL,
  project_id          INT UNSIGNED NULL,
  order_reference     VARCHAR(120) NULL,
  qty                 INT UNSIGNED NULL,
  final_unit_price    DECIMAL(14,4) NULL,
  real_landed_unit    DECIMAL(14,4) NULL,
  quality_rating      TINYINT UNSIGNED NULL,          -- 1..5
  on_time             TINYINT(1) NULL,
  notes               TEXT NULL,
  admin_id            INT UNSIGNED NOT NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_po_s FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_po_p FOREIGN KEY (project_id) REFERENCES research_projects(id) ON DELETE SET NULL,
  CONSTRAINT fk_po_a FOREIGN KEY (admin_id) REFERENCES admins(id),
  CONSTRAINT chk_po_q CHECK (quality_rating IS NULL OR quality_rating BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Cola de tareas del agente (24/7) e intervenciones humanas
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tasks (
  id                  BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  project_id          INT UNSIGNED NULL,
  project_supplier_id INT UNSIGNED NULL,
  type                ENUM('search','contact','send_message','poll_inbox','extract_quotes',
                           'negotiate','calc_costs','finalize_project','notify') NOT NULL,
  status              ENUM('pending','running','waiting_human','done','failed','cancelled')
                      NOT NULL DEFAULT 'pending',
  payload_json        JSON NULL,
  run_after           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempts            TINYINT UNSIGNED NOT NULL DEFAULT 0,
  max_attempts        TINYINT UNSIGNED NOT NULL DEFAULT 3,
  last_error          TEXT NULL,
  locked_by           VARCHAR(80) NULL,
  locked_at           DATETIME NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_tasks_ready (status, run_after)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS human_interventions (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  task_id         BIGINT UNSIGNED NULL,
  project_id      INT UNSIGNED NULL,
  reason          ENUM('captcha','login_required','mfa','unexpected_page','authorization_needed',
                       'policy_block','fraud_risk','platform_limit') NOT NULL,
  details         TEXT NOT NULL,
  screenshot_path VARCHAR(500) NULL,
  status          ENUM('open','resolved','dismissed') NOT NULL DEFAULT 'open',
  resolved_by     INT UNSIGNED NULL,
  resolution_note VARCHAR(500) NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at     DATETIME NULL,
  KEY idx_hi_open (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  level       ENUM('info','action_required','alert') NOT NULL DEFAULT 'info',
  subject     VARCHAR(255) NOT NULL,
  body        TEXT NOT NULL,
  link        VARCHAR(500) NULL,
  status      ENUM('pending','sent','failed') NOT NULL DEFAULT 'pending',
  read_at     DATETIME NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  sent_at     DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Auditoría APPEND-ONLY (triggers impiden UPDATE/DELETE)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor       ENUM('agent','admin','system','api') NOT NULL,
  actor_id    VARCHAR(80) NULL,
  action      VARCHAR(80) NOT NULL,
  entity      VARCHAR(60) NULL,
  entity_id   VARCHAR(40) NULL,
  details_json JSON NULL,
  ip          VARCHAR(45) NULL,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  KEY idx_audit_entity (entity, entity_id),
  KEY idx_audit_time (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TRIGGER IF EXISTS audit_no_update;
DROP TRIGGER IF EXISTS audit_no_delete;
DELIMITER //
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW
BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log es inmutable'; END//
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_log FOR EACH ROW
BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log es inmutable'; END//
DELIMITER ;

-- Estado clave/valor del agente (heartbeat, límites diarios…)
CREATE TABLE IF NOT EXISTS agent_state (
  state_key   VARCHAR(80) PRIMARY KEY,
  state_value VARCHAR(1000) NOT NULL,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
