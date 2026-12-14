BEGIN;

CREATE TABLE alembic_version (
    version_num VARCHAR(32) NOT NULL, 
    CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num)
);

-- Running upgrade  -> 0001_phase1_foundation

CREATE TYPE userrole AS ENUM ('ADMIN', 'CLIENT', 'USER', 'PROJECT_MANAGER', 'OPERATIONS_HEAD', 'ENGINEER', 'QC_REVIEWER', 'FIELD', 'FINANCE');

CREATE TABLE users (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(255) NOT NULL, 
    email VARCHAR(255) NOT NULL, 
    phone VARCHAR(50) NOT NULL, 
    password_hash VARCHAR(255) NOT NULL, 
    role userrole NOT NULL, 
    is_verified BOOLEAN DEFAULT 0 NOT NULL, 
    is_active BOOLEAN DEFAULT 1 NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_users_email ON users (email);

CREATE UNIQUE INDEX ix_users_phone ON users (phone);

CREATE TABLE roles (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(64) NOT NULL, 
    description TEXT, 
    is_system BOOLEAN DEFAULT 0 NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_roles_name ON roles (name);

CREATE TABLE permissions (
    id VARCHAR(36) NOT NULL, 
    code VARCHAR(120) NOT NULL, 
    description TEXT, 
    PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_permissions_code ON permissions (code);

CREATE TABLE role_permissions (
    role_id VARCHAR(36) NOT NULL, 
    permission_id VARCHAR(36) NOT NULL, 
    PRIMARY KEY (role_id, permission_id), 
    FOREIGN KEY(role_id) REFERENCES roles (id) ON DELETE CASCADE, 
    FOREIGN KEY(permission_id) REFERENCES permissions (id) ON DELETE CASCADE
);

CREATE TABLE user_roles (
    user_id VARCHAR(36) NOT NULL, 
    role_id VARCHAR(36) NOT NULL, 
    assigned_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (user_id, role_id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(role_id) REFERENCES roles (id) ON DELETE CASCADE
);

CREATE TABLE customers (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(255) NOT NULL, 
    customer_code VARCHAR(50) NOT NULL, 
    email VARCHAR(255), 
    phone VARCHAR(50), 
    billing_address TEXT, 
    status VARCHAR(30) DEFAULT 'ACTIVE' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id)
);

CREATE INDEX ix_customers_name ON customers (name);

CREATE UNIQUE INDEX ix_customers_customer_code ON customers (customer_code);

CREATE INDEX ix_customers_email ON customers (email);

CREATE TABLE customer_users (
    id VARCHAR(36) NOT NULL, 
    customer_id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_customer_user UNIQUE (customer_id, user_id), 
    FOREIGN KEY(customer_id) REFERENCES customers (id), 
    FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_customer_users_customer_id ON customer_users (customer_id);

CREATE INDEX ix_customer_users_user_id ON customer_users (user_id);

CREATE TYPE projectstatus AS ENUM ('REQUESTED', 'ESTIMATING', 'AWARDED', 'PLANNING', 'ENGINEERING', 'QC', 'CLIENT_REVIEW', 'APPROVED', 'EXECUTION', 'CLOSEOUT', 'ARCHIVED');

CREATE TYPE projectpriority AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

CREATE TABLE projects (
    id VARCHAR(36) NOT NULL, 
    project_number VARCHAR(30) NOT NULL, 
    customer_id VARCHAR(36) NOT NULL, 
    name VARCHAR(255) NOT NULL, 
    description TEXT, 
    project_type VARCHAR(80), 
    site_location VARCHAR(255), 
    status projectstatus NOT NULL, 
    priority projectpriority NOT NULL, 
    manager_id VARCHAR(36), 
    start_date DATE, 
    due_date DATE, 
    progress FLOAT DEFAULT 0.0 NOT NULL, 
    contract_value FLOAT, 
    budget FLOAT, 
    version INTEGER DEFAULT 1 NOT NULL, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    archived_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(customer_id) REFERENCES customers (id), 
    FOREIGN KEY(manager_id) REFERENCES users (id), 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE UNIQUE INDEX ix_projects_project_number ON projects (project_number);

CREATE INDEX ix_projects_customer_id ON projects (customer_id);

CREATE INDEX ix_projects_status ON projects (status);

CREATE INDEX ix_projects_manager_id ON projects (manager_id);

CREATE INDEX ix_projects_status_due ON projects (status, due_date);

CREATE TYPE projectrole AS ENUM ('MANAGER', 'OPERATIONS', 'ENGINEER', 'QC', 'FIELD', 'VIEWER');

CREATE TABLE project_members (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    project_role projectrole NOT NULL, 
    granted_by VARCHAR(36), 
    granted_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_project_member UNIQUE (project_id, user_id), 
    FOREIGN KEY(project_id) REFERENCES projects (id), 
    FOREIGN KEY(user_id) REFERENCES users (id), 
    FOREIGN KEY(granted_by) REFERENCES users (id)
);

CREATE INDEX ix_project_members_project_id ON project_members (project_id);

CREATE INDEX ix_project_members_user_id ON project_members (user_id);

CREATE TABLE project_client_shares (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    customer_id VARCHAR(36) NOT NULL, 
    shared_by VARCHAR(36), 
    shared_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_project_client_share UNIQUE (project_id, customer_id), 
    FOREIGN KEY(project_id) REFERENCES projects (id), 
    FOREIGN KEY(customer_id) REFERENCES customers (id), 
    FOREIGN KEY(shared_by) REFERENCES users (id)
);

CREATE INDEX ix_project_client_shares_project_id ON project_client_shares (project_id);

CREATE INDEX ix_project_client_shares_customer_id ON project_client_shares (customer_id);

CREATE TABLE audit_events (
    id VARCHAR(36) NOT NULL, 
    actor_id VARCHAR(36), 
    action VARCHAR(80) NOT NULL, 
    entity_type VARCHAR(50) NOT NULL, 
    entity_id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36), 
    detail JSON, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id)
);

CREATE INDEX ix_audit_events_actor_id ON audit_events (actor_id);

CREATE INDEX ix_audit_events_action ON audit_events (action);

CREATE INDEX ix_audit_events_project_id ON audit_events (project_id);

CREATE INDEX ix_audit_events_created_at ON audit_events (created_at);

CREATE INDEX ix_audit_entity ON audit_events (entity_type, entity_id);

CREATE TABLE oauth_tokens (
    id VARCHAR(36) NOT NULL, 
    provider VARCHAR(50) NOT NULL, 
    account_label VARCHAR(120) DEFAULT 'default' NOT NULL, 
    access_token_encrypted TEXT NOT NULL, 
    refresh_token_encrypted TEXT NOT NULL, 
    token_type VARCHAR(32) DEFAULT 'bearer' NOT NULL, 
    scope VARCHAR(255), 
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    external_user_id VARCHAR(120), 
    external_user_email VARCHAR(255), 
    external_user_name VARCHAR(255), 
    connected_by_user_id VARCHAR(36), 
    last_refreshed_at TIMESTAMP WITH TIME ZONE, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_oauth_provider_account UNIQUE (provider, account_label), 
    FOREIGN KEY(connected_by_user_id) REFERENCES users (id)
);

CREATE INDEX ix_oauth_tokens_provider ON oauth_tokens (provider);

CREATE TABLE documents (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    category VARCHAR(120) DEFAULT 'GENERAL' NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    file_name VARCHAR(255) NOT NULL, 
    current_version INTEGER DEFAULT 1 NOT NULL, 
    is_client_visible BOOLEAN DEFAULT 1 NOT NULL, 
    created_by VARCHAR(36) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_documents_project_id ON documents (project_id);

CREATE INDEX ix_documents_category ON documents (category);

CREATE TYPE uploadstatus AS ENUM ('PENDING', 'UPLOADED', 'FAILED');

CREATE TABLE document_versions (
    id VARCHAR(36) NOT NULL, 
    document_id VARCHAR(36) NOT NULL, 
    version_number INTEGER DEFAULT 1 NOT NULL, 
    object_key VARCHAR(1024) NOT NULL, 
    bucket VARCHAR(255) NOT NULL, 
    mime_type VARCHAR(150) NOT NULL, 
    size_bytes BIGINT DEFAULT 0 NOT NULL, 
    sha256_checksum VARCHAR(128), 
    upload_status uploadstatus NOT NULL, 
    uploaded_by VARCHAR(36) NOT NULL, 
    created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
    completed_at TIMESTAMP WITH TIME ZONE, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_document_version_number UNIQUE (document_id, version_number), 
    FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE CASCADE, 
    FOREIGN KEY(uploaded_by) REFERENCES users (id)
);

CREATE INDEX ix_document_versions_document_id ON document_versions (document_id);

CREATE INDEX ix_document_versions_upload_status ON document_versions (upload_status);

CREATE TABLE work_orders (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    wo_number VARCHAR(50) NOT NULL, 
    scope TEXT NOT NULL, 
    stage VARCHAR(50) DEFAULT 'Draft' NOT NULL, 
    budget_hours FLOAT DEFAULT 0.0 NOT NULL, 
    actual_hours FLOAT DEFAULT 0.0 NOT NULL, 
    target_date DATE, 
    assigned_to VARCHAR(36), 
    assigned_lead VARCHAR(120), 
    drawing_ref VARCHAR(120), 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(assigned_to) REFERENCES users (id), 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_work_orders_project_id ON work_orders (project_id);

CREATE UNIQUE INDEX ix_work_orders_wo_number ON work_orders (wo_number);

CREATE INDEX ix_work_orders_stage ON work_orders (stage);

CREATE TABLE drawings (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36), 
    drawing_number VARCHAR(80) NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    version_set VARCHAR(120) DEFAULT 'REV 00' NOT NULL, 
    tags VARCHAR(255), 
    elevation_title VARCHAR(255), 
    modules_desc TEXT, 
    status VARCHAR(40) DEFAULT 'DRAFT' NOT NULL, 
    current_revision VARCHAR(30) DEFAULT 'REV00' NOT NULL, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_project_drawing_number UNIQUE (project_id, drawing_number), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE SET NULL, 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_drawings_project_id ON drawings (project_id);

CREATE INDEX ix_drawings_work_order_id ON drawings (work_order_id);

CREATE INDEX ix_drawings_status ON drawings (status);

CREATE TABLE drawing_revisions (
    id VARCHAR(36) NOT NULL, 
    drawing_id VARCHAR(36) NOT NULL, 
    revision_code VARCHAR(30) NOT NULL, 
    document_id VARCHAR(36), 
    notes TEXT, 
    status VARCHAR(40) DEFAULT 'DRAFT' NOT NULL, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(drawing_id) REFERENCES drawings (id) ON DELETE CASCADE, 
    FOREIGN KEY(document_id) REFERENCES documents (id) ON DELETE SET NULL, 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_drawing_revisions_drawing_id ON drawing_revisions (drawing_id);

CREATE TABLE rate_history (
    id VARCHAR(36) NOT NULL, 
    role_name VARCHAR(120) NOT NULL, 
    hourly_rate FLOAT NOT NULL, 
    budget_hours FLOAT DEFAULT 0.0 NOT NULL, 
    currency VARCHAR(10) DEFAULT 'USD' NOT NULL, 
    effective_from DATE NOT NULL, 
    effective_to DATE, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_rate_history_role_name ON rate_history (role_name);

CREATE TABLE time_logs (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36), 
    user_id VARCHAR(36) NOT NULL, 
    hours FLOAT NOT NULL, 
    hourly_rate_snapshot FLOAT, 
    work_date DATE NOT NULL, 
    notes TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE SET NULL, 
    FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_time_logs_project_id ON time_logs (project_id);

CREATE INDEX ix_time_logs_work_order_id ON time_logs (work_order_id);

CREATE INDEX ix_time_logs_user_id ON time_logs (user_id);

CREATE TABLE workspaces (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(255) NOT NULL, 
    owner_id VARCHAR(36) NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(owner_id) REFERENCES users (id)
);

CREATE TABLE boards (
    id VARCHAR(36) NOT NULL, 
    workspace_id VARCHAR(36) NOT NULL, 
    name VARCHAR(255) NOT NULL, 
    created_by VARCHAR(36) NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(workspace_id) REFERENCES workspaces (id), 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE TABLE groups (
    id VARCHAR(36) NOT NULL, 
    board_id VARCHAR(36) NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    color_hex VARCHAR(7) DEFAULT '#6366f1' NOT NULL, 
    position FLOAT DEFAULT 0.0 NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(board_id) REFERENCES boards (id)
);

CREATE TABLE items (
    id VARCHAR(36) NOT NULL, 
    group_id VARCHAR(36) NOT NULL, 
    name VARCHAR(255) NOT NULL, 
    position FLOAT DEFAULT 0.0 NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(group_id) REFERENCES groups (id)
);

CREATE TABLE column_values (
    item_id VARCHAR(36) NOT NULL, 
    column_id VARCHAR(100) NOT NULL, 
    value JSON NOT NULL, 
    PRIMARY KEY (item_id, column_id), 
    FOREIGN KEY(item_id) REFERENCES items (id)
);

CREATE TYPE channeltype AS ENUM ('TEAM', 'CLIENT', 'ITEM');

CREATE TABLE channels (
    id VARCHAR(36) NOT NULL, 
    workspace_id VARCHAR(36) NOT NULL, 
    name VARCHAR(100) NOT NULL, 
    type channeltype NOT NULL, 
    description VARCHAR(255), 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE
);

CREATE TABLE messages (
    id VARCHAR(36) NOT NULL, 
    channel_id VARCHAR(36), 
    item_id VARCHAR(36), 
    sender_id VARCHAR(36) NOT NULL, 
    content TEXT NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(channel_id) REFERENCES channels (id) ON DELETE CASCADE, 
    FOREIGN KEY(item_id) REFERENCES items (id) ON DELETE CASCADE, 
    FOREIGN KEY(sender_id) REFERENCES users (id) ON DELETE CASCADE
);

INSERT INTO alembic_version (version_num) VALUES ('0001_phase1_foundation') RETURNING alembic_version.version_num;

-- Running upgrade 0001_phase1_foundation -> 0002_review_workflow

ALTER TABLE projects ADD COLUMN actual_cost FLOAT;

ALTER TABLE projects ADD COLUMN organization_id VARCHAR(36);

ALTER TABLE projects ADD COLUMN is_archived BOOLEAN DEFAULT 0 NOT NULL;

ALTER TABLE projects ADD COLUMN review_status VARCHAR(50) DEFAULT 'pending' NOT NULL;

ALTER TABLE projects ADD COLUMN reviewed_by VARCHAR(36);

ALTER TABLE projects ADD COLUMN reviewed_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE projects ADD COLUMN rejection_reason TEXT;

ALTER TABLE projects ADD COLUMN info_request_notes TEXT;

ALTER TABLE projects ADD COLUMN submitted_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE projects ADD COLUMN approved_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE projects ADD COLUMN started_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE project_members ADD COLUMN access_scope VARCHAR(50);

ALTER TABLE project_members ADD COLUMN assigned_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE project_members ADD COLUMN assigned_by VARCHAR(36);

ALTER TABLE project_members ADD COLUMN is_active BOOLEAN DEFAULT 1 NOT NULL;

ALTER TABLE audit_events ADD COLUMN before_state TEXT;

ALTER TABLE audit_events ADD COLUMN after_state TEXT;

ALTER TABLE audit_events ADD COLUMN metadata TEXT;

ALTER TABLE audit_events ADD COLUMN request_id VARCHAR(100);

CREATE TABLE project_reviews (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    reviewer_id VARCHAR(36), 
    action VARCHAR(50) NOT NULL, 
    notes TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);

CREATE TABLE notifications (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    type VARCHAR(50) NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    message TEXT, 
    entity_type VARCHAR(50), 
    entity_id VARCHAR(36), 
    action_url VARCHAR(500), 
    is_read BOOLEAN DEFAULT 0 NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id)
);

CREATE TABLE email_log (
    id VARCHAR(36) NOT NULL, 
    recipient_email VARCHAR(255) NOT NULL, 
    subject VARCHAR(500), 
    body_preview TEXT, 
    status VARCHAR(50) DEFAULT 'pending' NOT NULL, 
    error_message TEXT, 
    sent_at TIMESTAMP WITHOUT TIME ZONE, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id)
);

CREATE INDEX idx_projects_review_status ON projects (review_status);

CREATE INDEX idx_project_reviews_project ON project_reviews (project_id);

CREATE INDEX idx_notifications_user ON notifications (user_id, is_read);

CREATE INDEX idx_notifications_created ON notifications (created_at);

UPDATE alembic_version SET version_num='0002_review_workflow' WHERE alembic_version.version_num = '0001_phase1_foundation';

-- Running upgrade 0002_review_workflow -> 0003_workflow_state_machine

COMMIT;

ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'PRODUCT_ENGINEER';

ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'TEAM_LEAD';

ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'SALES';

ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'HR';

BEGIN;

ALTER TABLE projects ADD COLUMN workflow_state VARCHAR(30) DEFAULT 'pending_review' NOT NULL;

CREATE INDEX ix_projects_workflow_state ON projects (workflow_state);

UPDATE projects SET
  review_status = 'approved',
  workflow_state = CASE status
    WHEN 'ESTIMATING' THEN 'approved'
    WHEN 'AWARDED' THEN 'approved'
    WHEN 'PLANNING' THEN 'team_assigned'
    WHEN 'ENGINEERING' THEN 'in_progress'
    WHEN 'QC' THEN 'qc_review'
    WHEN 'CLIENT_REVIEW' THEN 'client_review'
    WHEN 'APPROVED' THEN 'approved_released'
    WHEN 'EXECUTION' THEN 'production_field'
    WHEN 'CLOSEOUT' THEN 'closeout'
    WHEN 'ARCHIVED' THEN 'archived'
    ELSE 'approved' END
WHERE status <> 'REQUESTED' AND review_status = 'pending';

UPDATE projects SET workflow_state = CASE review_status
    WHEN 'rejected' THEN 'rejected'
    WHEN 'info_requested' THEN 'info_requested'
    WHEN 'approved' THEN workflow_state
    WHEN 'draft' THEN 'draft'
    ELSE 'pending_review' END
WHERE status = 'REQUESTED' OR review_status IN ('rejected', 'info_requested', 'draft');

ALTER TABLE projects ADD CONSTRAINT fk_projects_reviewed_by_users FOREIGN KEY(reviewed_by) REFERENCES users (id);

ALTER TABLE project_reviews ADD CONSTRAINT fk_project_reviews_reviewer_users FOREIGN KEY(reviewer_id) REFERENCES users (id);

ALTER TABLE notifications ADD CONSTRAINT fk_notifications_user_users FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE;

ALTER TABLE project_members ADD CONSTRAINT fk_project_members_assigned_by_users FOREIGN KEY(assigned_by) REFERENCES users (id);

DROP INDEX idx_notifications_created;

CREATE INDEX idx_notifications_created ON notifications (created_at DESC);

UPDATE alembic_version SET version_num='0003_workflow_state_machine' WHERE alembic_version.version_num = '0002_review_workflow';

-- Running upgrade 0003_workflow_state_machine -> 0004_user_organization_id

ALTER TABLE users ADD COLUMN organization_id VARCHAR(36);

CREATE INDEX ix_users_organization_id ON users (organization_id);

UPDATE alembic_version SET version_num='0004_user_organization_id' WHERE alembic_version.version_num = '0003_workflow_state_machine';

-- Running upgrade 0004_user_organization_id -> 0005_work_orders_tasks

ALTER TABLE work_orders ADD COLUMN title VARCHAR(255);

ALTER TABLE work_orders ADD COLUMN description TEXT;

ALTER TABLE work_orders ADD COLUMN status VARCHAR(50) DEFAULT 'Draft' NOT NULL;

ALTER TABLE work_orders ADD COLUMN due_date DATE;

ALTER TABLE work_orders ADD COLUMN owner_id VARCHAR(36);

CREATE INDEX ix_work_orders_status ON work_orders (status);

CREATE TABLE tasks (
    id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    description TEXT, 
    status VARCHAR(50) DEFAULT 'Todo' NOT NULL, 
    assigned_user_id VARCHAR(36), 
    due_date DATE, 
    estimated_hours FLOAT DEFAULT '0' NOT NULL, 
    notes TEXT, 
    completed_at TIMESTAMP WITHOUT TIME ZONE, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE CASCADE, 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(assigned_user_id) REFERENCES users (id), 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_tasks_work_order_id ON tasks (work_order_id);

CREATE INDEX ix_tasks_project_id ON tasks (project_id);

CREATE INDEX ix_tasks_status ON tasks (status);

CREATE INDEX ix_tasks_assigned_user_id ON tasks (assigned_user_id);

UPDATE alembic_version SET version_num='0005_work_orders_tasks' WHERE alembic_version.version_num = '0004_user_organization_id';

-- Running upgrade 0005_work_orders_tasks -> 0006_role_dashboards_work_orders

ALTER TABLE work_orders ADD COLUMN room_name VARCHAR(255);

ALTER TABLE work_orders ADD COLUMN elevation_count INTEGER DEFAULT '1' NOT NULL;

ALTER TABLE work_orders ADD COLUMN level VARCHAR(80);

ALTER TABLE work_orders ADD COLUMN work_type VARCHAR(80);

ALTER TABLE work_orders ADD COLUMN product_type VARCHAR(120);

ALTER TABLE work_orders ADD COLUMN engineer_id VARCHAR(36);

ALTER TABLE work_orders ADD COLUMN qc_id VARCHAR(36);

ALTER TABLE work_orders ADD COLUMN estimated_engineer_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN estimated_qc_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN qc_notes TEXT;

ALTER TABLE work_orders ADD COLUMN drawing_document_id VARCHAR(36);

ALTER TABLE work_orders ADD COLUMN drawing_file_name VARCHAR(255);

ALTER TABLE work_orders ADD COLUMN drawing_mime_type VARCHAR(120);

ALTER TABLE work_orders ADD COLUMN drawing_size_bytes INTEGER;

ALTER TABLE work_orders ADD COLUMN drawing_storage_path VARCHAR(500);

ALTER TABLE work_orders ADD COLUMN drawing_uploaded_at TIMESTAMP WITHOUT TIME ZONE;

CREATE INDEX ix_work_orders_engineer_id ON work_orders (engineer_id);

CREATE INDEX ix_work_orders_qc_id ON work_orders (qc_id);

ALTER TABLE time_logs ADD COLUMN started_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE time_logs ADD COLUMN ended_at TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE time_logs ADD COLUMN is_running BOOLEAN DEFAULT 0 NOT NULL;

CREATE INDEX ix_time_logs_is_running ON time_logs (is_running);

UPDATE alembic_version SET version_num='0006_role_dashboards_work_orders' WHERE alembic_version.version_num = '0005_work_orders_tasks';

-- Running upgrade 0006_role_dashboards_work_orders -> 0007_work_order_documents

CREATE TABLE work_order_documents (
    id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36) NOT NULL, 
    file_name VARCHAR(255) NOT NULL, 
    s3_key VARCHAR(500) NOT NULL, 
    file_size INTEGER DEFAULT '0' NOT NULL, 
    mime_type VARCHAR(120) DEFAULT 'application/pdf' NOT NULL, 
    uploaded_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE CASCADE, 
    FOREIGN KEY(uploaded_by) REFERENCES users (id)
);

CREATE INDEX ix_work_order_documents_work_order_id ON work_order_documents (work_order_id);

UPDATE alembic_version SET version_num='0007_work_order_documents' WHERE alembic_version.version_num = '0006_role_dashboards_work_orders';

-- Running upgrade 0007_work_order_documents -> 0008_unified_project_workspace

ALTER TABLE work_orders ADD COLUMN code VARCHAR(50);

ALTER TABLE work_orders ADD COLUMN estimated_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN sheet_id VARCHAR(80);

ALTER TABLE work_orders ADD COLUMN assigned_engineer_id VARCHAR(36);

CREATE INDEX ix_work_orders_code ON work_orders (code);

CREATE INDEX ix_work_orders_sheet_id ON work_orders (sheet_id);

CREATE INDEX ix_work_orders_assigned_engineer_id ON work_orders (assigned_engineer_id);

ALTER TABLE time_logs ADD COLUMN start_time TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE time_logs ADD COLUMN end_time TIMESTAMP WITHOUT TIME ZONE;

ALTER TABLE time_logs ADD COLUMN duration_minutes FLOAT;

CREATE TABLE project_documents (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    folder_type VARCHAR(40) NOT NULL, 
    sheet_id VARCHAR(80), 
    file_name VARCHAR(255) NOT NULL, 
    s3_key VARCHAR(500) NOT NULL, 
    uploaded_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(uploaded_by) REFERENCES users (id)
);

CREATE INDEX ix_project_documents_project_id ON project_documents (project_id);

CREATE INDEX ix_project_documents_folder_type ON project_documents (folder_type);

CREATE INDEX ix_project_documents_sheet_id ON project_documents (sheet_id);

CREATE TABLE project_notes (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    content TEXT DEFAULT '' NOT NULL, 
    updated_by VARCHAR(36), 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id), 
    UNIQUE (project_id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(updated_by) REFERENCES users (id)
);

CREATE UNIQUE INDEX ix_project_notes_project_id ON project_notes (project_id);

UPDATE alembic_version SET version_num='0008_unified_project_workspace' WHERE alembic_version.version_num = '0007_work_order_documents';

-- Running upgrade 0008_unified_project_workspace -> 0009_millwork_wbs_breakdowns

ALTER TABLE work_orders ADD COLUMN rfi_ref VARCHAR(120);

ALTER TABLE work_orders ADD COLUMN arch_plan_ref VARCHAR(120);

ALTER TABLE work_orders ADD COLUMN arch_elevation_ref VARCHAR(120);

ALTER TABLE work_orders ADD COLUMN mod_number VARCHAR(80);

ALTER TABLE work_orders ADD COLUMN room_number VARCHAR(80);

ALTER TABLE work_orders ADD COLUMN quantity INTEGER DEFAULT '1' NOT NULL;

ALTER TABLE work_orders ADD COLUMN is_mockup BOOLEAN DEFAULT 0 NOT NULL;

ALTER TABLE work_orders ADD COLUMN remarks TEXT;

ALTER TABLE work_orders ADD COLUMN similar_elevation_ref VARCHAR(120);

ALTER TABLE work_orders ADD COLUMN assigned_2d_engineer_id VARCHAR(36);

ALTER TABLE work_orders ADD COLUMN assigned_qc_id VARCHAR(36);

ALTER TABLE work_orders ADD COLUMN eng_planned_date DATE;

ALTER TABLE work_orders ADD COLUMN qc_planned_date DATE;

ALTER TABLE work_orders ADD COLUMN eng_estimated_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN qc_estimated_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN eng_actual_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN qc_actual_hours FLOAT DEFAULT '0' NOT NULL;

ALTER TABLE work_orders ADD COLUMN priority VARCHAR(40) DEFAULT 'MEDIUM' NOT NULL;

ALTER TABLE work_orders ADD COLUMN eng_status VARCHAR(50) DEFAULT 'Pending' NOT NULL;

ALTER TABLE work_orders ADD COLUMN qc_status VARCHAR(50) DEFAULT 'Pending' NOT NULL;

ALTER TABLE work_orders ADD COLUMN estimation_snapshot TEXT;

ALTER TABLE work_orders ADD COLUMN updated_by VARCHAR(36);

CREATE INDEX ix_work_orders_assigned_qc_id ON work_orders (assigned_qc_id);

CREATE INDEX ix_work_orders_eng_status ON work_orders (eng_status);

CREATE INDEX ix_work_orders_qc_status ON work_orders (qc_status);

CREATE TABLE work_order_breakdowns (
    id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36) NOT NULL, 
    category VARCHAR(40) DEFAULT 'engineering' NOT NULL, 
    task_name VARCHAR(160) NOT NULL, 
    assigned_engineer_id VARCHAR(36), 
    assigned_qc_id VARCHAR(36), 
    estimated_hours FLOAT DEFAULT '0' NOT NULL, 
    actual_hours FLOAT DEFAULT '0' NOT NULL, 
    planned_date DATE, 
    completed_at TIMESTAMP WITHOUT TIME ZONE, 
    status VARCHAR(50) DEFAULT 'Pending' NOT NULL, 
    comments TEXT, 
    sequence_order INTEGER DEFAULT '1' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE CASCADE, 
    FOREIGN KEY(assigned_engineer_id) REFERENCES users (id), 
    FOREIGN KEY(assigned_qc_id) REFERENCES users (id)
);

CREATE INDEX ix_wo_breakdowns_work_order_id ON work_order_breakdowns (work_order_id);

CREATE INDEX ix_wo_breakdowns_category ON work_order_breakdowns (category);

CREATE INDEX ix_wo_breakdowns_status ON work_order_breakdowns (status);

ALTER TABLE time_logs ADD COLUMN breakdown_id VARCHAR(36);

CREATE INDEX ix_time_logs_breakdown_id ON time_logs (breakdown_id);

UPDATE alembic_version SET version_num='0009_millwork_wbs_breakdowns' WHERE alembic_version.version_num = '0008_unified_project_workspace';

-- Running upgrade 0009_millwork_wbs_breakdowns -> 0010_qc_101_checklist

CREATE TABLE qc_checklist_categories (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    display_order INTEGER DEFAULT '1' NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_qc_checklist_categories_name UNIQUE (name)
);

CREATE TABLE qc_checklist_items (
    id VARCHAR(36) NOT NULL, 
    category_id VARCHAR(36) NOT NULL, 
    item_text TEXT NOT NULL, 
    display_order INTEGER DEFAULT '1' NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(category_id) REFERENCES qc_checklist_categories (id) ON DELETE CASCADE
);

CREATE INDEX ix_qc_checklist_items_category_id ON qc_checklist_items (category_id);

CREATE TABLE qc_review_responses (
    id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36) NOT NULL, 
    checklist_item_id VARCHAR(36) NOT NULL, 
    status VARCHAR(20) NOT NULL, 
    notes TEXT, 
    reviewed_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE CASCADE, 
    FOREIGN KEY(checklist_item_id) REFERENCES qc_checklist_items (id) ON DELETE CASCADE, 
    FOREIGN KEY(reviewed_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_qc_review_responses_work_order_id ON qc_review_responses (work_order_id);

CREATE INDEX ix_qc_review_responses_checklist_item_id ON qc_review_responses (checklist_item_id);

UPDATE alembic_version SET version_num='0010_qc_101_checklist' WHERE alembic_version.version_num = '0009_millwork_wbs_breakdowns';

-- Running upgrade 0010_qc_101_checklist -> 0011_employee_experience

CREATE TABLE employee_questions (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36), 
    work_order_id VARCHAR(36), 
    title VARCHAR(255) NOT NULL, 
    description TEXT, 
    status VARCHAR(50) DEFAULT 'Open' NOT NULL, 
    is_blocking BOOLEAN DEFAULT 0 NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE SET NULL, 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE SET NULL
);

CREATE INDEX ix_employee_questions_user_id ON employee_questions (user_id);

CREATE INDEX ix_employee_questions_project_id ON employee_questions (project_id);

CREATE INDEX ix_employee_questions_work_order_id ON employee_questions (work_order_id);

CREATE INDEX ix_employee_questions_status ON employee_questions (status);

CREATE TABLE question_messages (
    id VARCHAR(36) NOT NULL, 
    question_id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    message TEXT NOT NULL, 
    attachment_url VARCHAR(512), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(question_id) REFERENCES employee_questions (id) ON DELETE CASCADE, 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_question_messages_question_id ON question_messages (question_id);

CREATE INDEX ix_question_messages_user_id ON question_messages (user_id);

CREATE TABLE employee_achievements (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    achievement_type VARCHAR(100) NOT NULL, 
    awarded_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_employee_achievements_user_id ON employee_achievements (user_id);

UPDATE alembic_version SET version_num='0011_employee_experience' WHERE alembic_version.version_num = '0010_qc_101_checklist';

-- Running upgrade 0011_employee_experience -> 0012_learning_center

CREATE TABLE learning_courses (
    id VARCHAR(36) NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    description TEXT, 
    video_url VARCHAR(512) NOT NULL, 
    category VARCHAR(100) DEFAULT 'Millwork Engineering' NOT NULL, 
    duration_minutes INTEGER DEFAULT '15' NOT NULL, 
    thumbnail_label VARCHAR(120), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id)
);

CREATE INDEX ix_learning_courses_category ON learning_courses (category);

CREATE TABLE employee_enrollments (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    course_id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36), 
    assigned_by VARCHAR(36), 
    status VARCHAR(50) DEFAULT 'In Progress' NOT NULL, 
    progress INTEGER DEFAULT '0' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(course_id) REFERENCES learning_courses (id) ON DELETE CASCADE, 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE SET NULL, 
    FOREIGN KEY(assigned_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_employee_enrollments_user_id ON employee_enrollments (user_id);

CREATE INDEX ix_employee_enrollments_course_id ON employee_enrollments (course_id);

CREATE INDEX ix_employee_enrollments_work_order_id ON employee_enrollments (work_order_id);

CREATE INDEX ix_employee_enrollments_status ON employee_enrollments (status);

UPDATE alembic_version SET version_num='0012_learning_center' WHERE alembic_version.version_num = '0011_employee_experience';

-- Running upgrade 0012_learning_center -> 0013_multi_model_ai_platform

CREATE TABLE ai_knowledge_documents (
    id VARCHAR(36) NOT NULL, 
    title VARCHAR(255) NOT NULL, 
    source_type VARCHAR(80) NOT NULL, 
    version VARCHAR(40) DEFAULT 'v1.0' NOT NULL, 
    project_id VARCHAR(36), 
    allowed_roles VARCHAR(255) DEFAULT 'admin,product_engineer,team_lead,pm,project_manager,engineer,qc,qc_reviewer' NOT NULL, 
    s3_key VARCHAR(512), 
    is_active BOOLEAN DEFAULT 1 NOT NULL, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE SET NULL, 
    FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_ai_knowledge_documents_source_type ON ai_knowledge_documents (source_type);

CREATE INDEX ix_ai_knowledge_documents_project_id ON ai_knowledge_documents (project_id);

CREATE TABLE ai_knowledge_chunks (
    id VARCHAR(36) NOT NULL, 
    document_id VARCHAR(36) NOT NULL, 
    version VARCHAR(40) DEFAULT 'v1.0' NOT NULL, 
    chunk_index INTEGER DEFAULT '0' NOT NULL, 
    source_location VARCHAR(160) NOT NULL, 
    content TEXT NOT NULL, 
    embedding_json TEXT, 
    sparse_keywords TEXT, 
    access_scope VARCHAR(255) DEFAULT 'admin,product_engineer,team_lead,pm,project_manager,engineer,qc,qc_reviewer' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(document_id) REFERENCES ai_knowledge_documents (id) ON DELETE CASCADE
);

CREATE INDEX ix_ai_knowledge_chunks_document_id ON ai_knowledge_chunks (document_id);

CREATE TABLE ai_gateway_logs (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36), 
    user_role VARCHAR(50) DEFAULT 'engineer' NOT NULL, 
    request_category VARCHAR(60) NOT NULL, 
    model_id VARCHAR(120) NOT NULL, 
    project_id VARCHAR(36), 
    work_order_id VARCHAR(36), 
    prompt_summary TEXT NOT NULL, 
    response_summary TEXT, 
    citations_json TEXT, 
    latency_ms FLOAT DEFAULT '0.0' NOT NULL, 
    prompt_tokens INTEGER DEFAULT '0' NOT NULL, 
    completion_tokens INTEGER DEFAULT '0' NOT NULL, 
    estimated_cost_usd FLOAT DEFAULT '0.0' NOT NULL, 
    uncertainty_flagged BOOLEAN DEFAULT 0 NOT NULL, 
    escalated_to_question_id VARCHAR(36), 
    feedback_rating INTEGER, 
    feedback_comment TEXT, 
    status VARCHAR(40) DEFAULT 'success' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL, 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE SET NULL, 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE SET NULL
);

CREATE INDEX ix_ai_gateway_logs_user_id ON ai_gateway_logs (user_id);

CREATE INDEX ix_ai_gateway_logs_request_category ON ai_gateway_logs (request_category);

CREATE INDEX ix_ai_gateway_logs_model_id ON ai_gateway_logs (model_id);

CREATE INDEX ix_ai_gateway_logs_project_id ON ai_gateway_logs (project_id);

CREATE INDEX ix_ai_gateway_logs_work_order_id ON ai_gateway_logs (work_order_id);

CREATE TABLE ai_drawing_inspections (
    id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36) NOT NULL, 
    drawing_document_id VARCHAR(36), 
    model_id VARCHAR(120) DEFAULT 'Qwen/Qwen2.5-VL-7B-Instruct' NOT NULL, 
    sheet_title_detected VARCHAR(255), 
    dimensions_extracted_json TEXT, 
    materials_detected_json TEXT, 
    missing_annotations_json TEXT, 
    qc_101_precheck_json TEXT, 
    readiness_score INTEGER DEFAULT '85' NOT NULL, 
    is_preliminary BOOLEAN DEFAULT 1 NOT NULL, 
    engineer_verified BOOLEAN DEFAULT 0 NOT NULL, 
    verified_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE CASCADE, 
    FOREIGN KEY(verified_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_ai_drawing_inspections_work_order_id ON ai_drawing_inspections (work_order_id);

UPDATE alembic_version SET version_num='0013_multi_model_ai_platform' WHERE alembic_version.version_num = '0012_learning_center';

-- Running upgrade 0013_multi_model_ai_platform -> 0014_production_upgrade

CREATE TABLE project_folders (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    parent_id VARCHAR(36), 
    s3_prefix VARCHAR(512) NOT NULL, 
    is_deleted BOOLEAN DEFAULT false NOT NULL, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(parent_id) REFERENCES project_folders (id) ON DELETE SET NULL, 
    FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_project_folders_project_id ON project_folders (project_id);

CREATE INDEX ix_project_folders_parent_id ON project_folders (parent_id);

CREATE TABLE internal_qc_results (
    id VARCHAR(36) NOT NULL, 
    work_order_id VARCHAR(36) NOT NULL, 
    item_key VARCHAR(60) NOT NULL, 
    item_label VARCHAR(160) NOT NULL, 
    status VARCHAR(20) DEFAULT 'Pending' NOT NULL, 
    comment TEXT, 
    evidence VARCHAR(255), 
    checked_by VARCHAR(36), 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(work_order_id) REFERENCES work_orders (id) ON DELETE CASCADE, 
    FOREIGN KEY(checked_by) REFERENCES users (id) ON DELETE SET NULL, 
    CONSTRAINT uq_internal_qc_wo_item UNIQUE (work_order_id, item_key)
);

CREATE INDEX ix_internal_qc_results_work_order_id ON internal_qc_results (work_order_id);

UPDATE alembic_version SET version_num='0014_production_upgrade' WHERE alembic_version.version_num = '0013_multi_model_ai_platform';

-- Running upgrade 0014_production_upgrade -> 0015_client_portal_workflow

CREATE TABLE project_rooms (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    room_name VARCHAR(120) NOT NULL, 
    room_number VARCHAR(60) NOT NULL, 
    level VARCHAR(40), 
    elevation_count INTEGER, 
    arch_plan_ref VARCHAR(120), 
    arch_elevation_ref VARCHAR(120), 
    work_type VARCHAR(80), 
    product_type VARCHAR(80), 
    elevation_type VARCHAR(80), 
    mockup_required BOOLEAN, 
    mockup_status VARCHAR(40), 
    remark_rcp VARCHAR(255), 
    similar_type VARCHAR(60), 
    status VARCHAR(40), 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);

CREATE INDEX ix_project_rooms_project_id ON project_rooms (project_id);

CREATE INDEX ix_project_rooms_room_number ON project_rooms (room_number);

CREATE TABLE room_elevations (
    id VARCHAR(36) NOT NULL, 
    room_id VARCHAR(36) NOT NULL, 
    elevation_code VARCHAR(40) NOT NULL, 
    title VARCHAR(120) NOT NULL, 
    arch_reference VARCHAR(120), 
    work_type VARCHAR(80), 
    status VARCHAR(40), 
    drawing_url VARCHAR(255), 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(room_id) REFERENCES project_rooms (id) ON DELETE CASCADE
);

CREATE INDEX ix_room_elevations_room_id ON room_elevations (room_id);

CREATE TABLE project_blocks (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    rfi_ref VARCHAR(60), 
    arch_ref_name VARCHAR(140) NOT NULL, 
    mod VARCHAR(60), 
    product_type VARCHAR(80), 
    quantity INTEGER, 
    quantity_unit VARCHAR(20), 
    status VARCHAR(40), 
    planned_submission_date TIMESTAMP WITHOUT TIME ZONE, 
    actual_submission_date TIMESTAMP WITHOUT TIME ZONE, 
    client_review_date TIMESTAMP WITHOUT TIME ZONE, 
    approval_date TIMESTAMP WITHOUT TIME ZONE, 
    required_on_site_date TIMESTAMP WITHOUT TIME ZONE, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);

CREATE INDEX ix_project_blocks_project_id ON project_blocks (project_id);

CREATE TABLE project_rfis (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    rfi_number VARCHAR(60) NOT NULL, 
    affected_room_elevation VARCHAR(160), 
    change_type VARCHAR(80), 
    affected_count INTEGER, 
    remark TEXT NOT NULL, 
    status VARCHAR(40), 
    responsible_party VARCHAR(80), 
    response_due_date TIMESTAMP WITHOUT TIME ZONE, 
    revision_number INTEGER, 
    client_action_required BOOLEAN, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);

CREATE INDEX ix_project_rfis_project_id ON project_rfis (project_id);

CREATE INDEX ix_project_rfis_rfi_number ON project_rfis (rfi_number);

CREATE TABLE project_workstream_progress (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    workstream VARCHAR(40) NOT NULL, 
    status VARCHAR(40), 
    completion_percentage FLOAT, 
    client_remarks TEXT, 
    last_updated TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE
);

CREATE INDEX ix_project_workstream_progress_project_id ON project_workstream_progress (project_id);

CREATE TABLE client_approvals (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    document_id VARCHAR(36), 
    document_name VARCHAR(140) NOT NULL, 
    client_user_id VARCHAR(36) NOT NULL, 
    client_user_name VARCHAR(100), 
    action VARCHAR(40) NOT NULL, 
    comment TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(client_user_id) REFERENCES users (id)
);

CREATE INDEX ix_client_approvals_project_id ON client_approvals (project_id);

CREATE TABLE client_profiles (
    id VARCHAR(36) NOT NULL, 
    client_name VARCHAR(140) NOT NULL, 
    company_name VARCHAR(140) NOT NULL, 
    email VARCHAR(255) NOT NULL, 
    phone VARCHAR(60) NOT NULL, 
    website VARCHAR(255), 
    project_name VARCHAR(255) NOT NULL, 
    project_description TEXT, 
    start_date TIMESTAMP WITHOUT TIME ZONE, 
    expected_deadline TIMESTAMP WITHOUT TIME ZONE, 
    status VARCHAR(40) DEFAULT 'ACTIVE' NOT NULL, 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(created_by) REFERENCES users (id)
);

CREATE INDEX ix_client_profiles_client_name ON client_profiles (client_name);

CREATE INDEX ix_client_profiles_company_name ON client_profiles (company_name);

CREATE INDEX ix_client_profiles_email ON client_profiles (email);

CREATE TABLE client_support_tickets (
    id VARCHAR(36) NOT NULL, 
    ticket_number VARCHAR(40) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36), 
    project_name VARCHAR(255), 
    topic VARCHAR(100), 
    subject VARCHAR(255) NOT NULL, 
    description TEXT NOT NULL, 
    status VARCHAR(40) DEFAULT 'Open' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id)
);

CREATE INDEX ix_client_support_tickets_user_id ON client_support_tickets (user_id);

CREATE TABLE project_estimations (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    material_cost FLOAT DEFAULT '0' NOT NULL, 
    material_notes TEXT, 
    total_quantity FLOAT DEFAULT '0' NOT NULL, 
    quantity_summary TEXT, 
    labour_hours FLOAT DEFAULT '0' NOT NULL, 
    labour_cost FLOAT DEFAULT '0' NOT NULL, 
    total_estimated_cost FLOAT DEFAULT '0' NOT NULL, 
    estimated_duration_days INTEGER DEFAULT '30' NOT NULL, 
    internal_notes TEXT, 
    client_notes TEXT, 
    publish_status VARCHAR(30) DEFAULT 'Draft' NOT NULL, 
    published_snapshot TEXT, 
    updated_by VARCHAR(36), 
    approved_by VARCHAR(36), 
    published_at TIMESTAMP WITHOUT TIME ZONE, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(updated_by) REFERENCES users (id), 
    FOREIGN KEY(approved_by) REFERENCES users (id), 
    UNIQUE (project_id)
);

CREATE UNIQUE INDEX ix_project_estimations_project_id ON project_estimations (project_id);

CREATE INDEX ix_project_estimations_publish_status ON project_estimations (publish_status);

CREATE TABLE project_milestones (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    title VARCHAR(200) NOT NULL, 
    description TEXT, 
    phase VARCHAR(80) DEFAULT 'Planning' NOT NULL, 
    assigned_to VARCHAR(36), 
    start_date DATE, 
    end_date DATE, 
    progress FLOAT DEFAULT '0' NOT NULL, 
    status VARCHAR(40) DEFAULT 'Pending' NOT NULL, 
    publish_status VARCHAR(30) DEFAULT 'Draft' NOT NULL, 
    is_client_visible BOOLEAN DEFAULT false NOT NULL, 
    published_snapshot TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    updated_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(assigned_to) REFERENCES users (id)
);

CREATE INDEX ix_project_milestones_project_id ON project_milestones (project_id);

CREATE INDEX ix_project_milestones_publish_status ON project_milestones (publish_status);

CREATE TABLE project_updates (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    title VARCHAR(200) NOT NULL, 
    content TEXT NOT NULL, 
    update_type VARCHAR(40) DEFAULT 'Progress' NOT NULL, 
    author_id VARCHAR(36), 
    publish_status VARCHAR(30) DEFAULT 'Published' NOT NULL, 
    published_at TIMESTAMP WITHOUT TIME ZONE, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(author_id) REFERENCES users (id)
);

CREATE INDEX ix_project_updates_project_id ON project_updates (project_id);

CREATE TABLE project_approval_history (
    id VARCHAR(36) NOT NULL, 
    project_id VARCHAR(36) NOT NULL, 
    entity_type VARCHAR(40) NOT NULL, 
    entity_id VARCHAR(36), 
    action VARCHAR(40) NOT NULL, 
    actor_id VARCHAR(36), 
    notes TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE, 
    PRIMARY KEY (id), 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE CASCADE, 
    FOREIGN KEY(actor_id) REFERENCES users (id)
);

CREATE INDEX ix_project_approval_history_project_id ON project_approval_history (project_id);

CREATE INDEX ix_approval_hist_proj_created ON project_approval_history (project_id, created_at);

UPDATE alembic_version SET version_num='0015_client_portal_workflow' WHERE alembic_version.version_num = '0014_production_upgrade';

-- Running upgrade 0015_client_portal_workflow -> 0016_pgvector_phase0

CREATE EXTENSION IF NOT EXISTS vector;;

ALTER TABLE ai_knowledge_chunks ADD COLUMN embedding_vector VECTOR(1024);

UPDATE alembic_version SET version_num='0016_pgvector_phase0' WHERE alembic_version.version_num = '0015_client_portal_workflow';

-- Running upgrade 0016_pgvector_phase0 -> 0017_phase1_multitenancy_audit

ALTER TABLE projects ADD COLUMN organization_id VARCHAR(36);

CREATE INDEX ix_projects_organization_id ON projects (organization_id);

ALTER TABLE work_orders ADD COLUMN organization_id VARCHAR(36);

CREATE INDEX ix_work_orders_organization_id ON work_orders (organization_id);

ALTER TABLE time_logs ADD COLUMN organization_id VARCHAR(36);

CREATE INDEX ix_time_logs_organization_id ON time_logs (organization_id);

ALTER TABLE audit_events ADD COLUMN ip_address VARCHAR(64);

UPDATE alembic_version SET version_num='0017_phase1_multitenancy_audit' WHERE alembic_version.version_num = '0016_pgvector_phase0';

-- Running upgrade 0017_phase1_multitenancy_audit -> 0018_hr_and_social_tables

ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'HR';

CREATE TABLE attendance_logs (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    date DATE NOT NULL, 
    check_in_time TIMESTAMP WITHOUT TIME ZONE, 
    check_in_lat FLOAT, 
    check_in_lng FLOAT, 
    check_out_time TIMESTAMP WITHOUT TIME ZONE, 
    check_out_lat FLOAT, 
    check_out_lng FLOAT, 
    status VARCHAR(32) DEFAULT 'present' NOT NULL, 
    total_hours FLOAT DEFAULT '0' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_attendance_logs_user_id ON attendance_logs (user_id);

CREATE INDEX ix_attendance_logs_date ON attendance_logs (date);

CREATE TABLE leave_requests (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    leave_type VARCHAR(64) DEFAULT 'Casual' NOT NULL, 
    start_date DATE NOT NULL, 
    end_date DATE NOT NULL, 
    reason TEXT NOT NULL, 
    status VARCHAR(32) DEFAULT 'pending' NOT NULL, 
    approved_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(approved_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_leave_requests_user_id ON leave_requests (user_id);

CREATE INDEX ix_leave_requests_status ON leave_requests (status);

CREATE TABLE daily_worklogs (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    date DATE NOT NULL, 
    morning_plan TEXT, 
    eod_pulse TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_daily_worklogs_user_id ON daily_worklogs (user_id);

CREATE INDEX ix_daily_worklogs_date ON daily_worklogs (date);

CREATE TABLE spotlight_posts (
    id VARCHAR(36) NOT NULL, 
    author_id VARCHAR(36) NOT NULL, 
    category VARCHAR(80) DEFAULT 'General Updates' NOT NULL, 
    content TEXT NOT NULL, 
    image_url VARCHAR(512), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(author_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_spotlight_posts_author_id ON spotlight_posts (author_id);

CREATE INDEX ix_spotlight_posts_category ON spotlight_posts (category);

CREATE TABLE moments (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    category VARCHAR(80) DEFAULT 'Team Moments' NOT NULL, 
    caption TEXT NOT NULL, 
    image_url VARCHAR(512), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_moments_user_id ON moments (user_id);

CREATE INDEX ix_moments_category ON moments (category);

CREATE TABLE kpi_scores (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    month INTEGER NOT NULL, 
    year INTEGER NOT NULL, 
    attendance_score FLOAT DEFAULT '0' NOT NULL, 
    on_time_score FLOAT DEFAULT '0' NOT NULL, 
    task_score FLOAT DEFAULT '0' NOT NULL, 
    qc_score FLOAT DEFAULT '0' NOT NULL, 
    ownership_score FLOAT DEFAULT '0' NOT NULL, 
    overall_score FLOAT DEFAULT '0' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_kpi_scores_user_id ON kpi_scores (user_id);

CREATE INDEX ix_kpi_scores_month_year ON kpi_scores (month, year);

UPDATE alembic_version SET version_num='0018_hr_and_social_tables' WHERE alembic_version.version_num = '0017_phase1_multitenancy_audit';

-- Running upgrade 0018_hr_and_social_tables -> 0019_team_messages_table

CREATE TABLE team_messages (
    id VARCHAR(36) NOT NULL, 
    sender_id VARCHAR(36) NOT NULL, 
    receiver_id VARCHAR(36), 
    group_id VARCHAR(80), 
    message TEXT NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(sender_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(receiver_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_team_messages_sender_id ON team_messages (sender_id);

CREATE INDEX ix_team_messages_receiver_id ON team_messages (receiver_id);

CREATE INDEX ix_team_messages_group_id ON team_messages (group_id);

CREATE INDEX ix_team_messages_created_at ON team_messages (created_at);

UPDATE alembic_version SET version_num='0019_team_messages_table' WHERE alembic_version.version_num = '0018_hr_and_social_tables';

-- Running upgrade 0019_team_messages_table -> 0020_user_profile_fields

ALTER TABLE users ADD COLUMN bio TEXT;

ALTER TABLE users ADD COLUMN avatar_url VARCHAR(512);

UPDATE alembic_version SET version_num='0020_user_profile_fields' WHERE alembic_version.version_num = '0019_team_messages_table';

-- Running upgrade 0020_user_profile_fields -> 0021_reporting_hierarchy

ALTER TABLE users ADD COLUMN manager_id VARCHAR(36);

ALTER TABLE users ADD FOREIGN KEY(manager_id) REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX ix_users_manager_id ON users (manager_id);

ALTER TABLE users ADD COLUMN team_id VARCHAR(36);

CREATE INDEX ix_users_team_id ON users (team_id);

UPDATE alembic_version SET version_num='0021_reporting_hierarchy' WHERE alembic_version.version_num = '0020_user_profile_fields';

-- Running upgrade 0021_reporting_hierarchy -> 0022_org_teams_table

CREATE TABLE org_teams (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(120) NOT NULL, 
    team_lead_id VARCHAR(36), 
    organization_id VARCHAR(36), 
    is_active INTEGER DEFAULT '1' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(team_lead_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_org_teams_team_lead_id ON org_teams (team_lead_id);

CREATE INDEX ix_org_teams_org_id ON org_teams (organization_id);

UPDATE alembic_version SET version_num='0022_org_teams_table' WHERE alembic_version.version_num = '0021_reporting_hierarchy';

-- Running upgrade 0022_org_teams_table -> 0023_advanced_spotlight

ALTER TABLE spotlight_posts ADD COLUMN image_urls TEXT;

ALTER TABLE spotlight_posts ADD COLUMN updated_at TIMESTAMP WITHOUT TIME ZONE;

CREATE TABLE spotlight_likes (
    id VARCHAR(36) NOT NULL, 
    post_id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_spotlight_like_post_user UNIQUE (post_id, user_id), 
    FOREIGN KEY(post_id) REFERENCES spotlight_posts (id) ON DELETE CASCADE, 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_spotlight_likes_post_id ON spotlight_likes (post_id);

CREATE INDEX ix_spotlight_likes_user_id ON spotlight_likes (user_id);

CREATE TABLE spotlight_comments (
    id VARCHAR(36) NOT NULL, 
    post_id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    parent_id VARCHAR(36), 
    content TEXT NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(post_id) REFERENCES spotlight_posts (id) ON DELETE CASCADE, 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(parent_id) REFERENCES spotlight_comments (id) ON DELETE CASCADE
);

CREATE INDEX ix_spotlight_comments_post_id ON spotlight_comments (post_id);

CREATE INDEX ix_spotlight_comments_user_id ON spotlight_comments (user_id);

CREATE INDEX ix_spotlight_comments_parent_id ON spotlight_comments (parent_id);

UPDATE alembic_version SET version_num='0023_advanced_spotlight' WHERE alembic_version.version_num = '0022_org_teams_table';

-- Running upgrade 0023_advanced_spotlight -> 0024_public_holidays_table

CREATE TABLE public_holidays (
    id VARCHAR(36) NOT NULL, 
    name VARCHAR(160) NOT NULL, 
    date DATE NOT NULL, 
    description TEXT, 
    organization_id VARCHAR(36), 
    created_by VARCHAR(36), 
    created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_public_holidays_date ON public_holidays (date);

CREATE INDEX ix_public_holidays_org_id ON public_holidays (organization_id);

UPDATE alembic_version SET version_num='0024_public_holidays_table' WHERE alembic_version.version_num = '0023_advanced_spotlight';

-- Running upgrade 0024_public_holidays_table -> 0025_user_profile_ext

ALTER TABLE users ADD COLUMN date_of_birth VARCHAR(32);

ALTER TABLE users ADD COLUMN city VARCHAR(120);

ALTER TABLE users ADD COLUMN employee_code VARCHAR(64);

ALTER TABLE users ADD COLUMN department VARCHAR(120);

ALTER TABLE users ADD COLUMN designation VARCHAR(120);

UPDATE alembic_version SET version_num='0025_user_profile_ext' WHERE alembic_version.version_num = '0024_public_holidays_table';

-- Running upgrade 0025_user_profile_ext -> 0026_kpi_settings_table

CREATE TABLE kpi_settings (
    id VARCHAR(36) NOT NULL, 
    organization_id VARCHAR(36), 
    attendance_weight FLOAT DEFAULT '15.0' NOT NULL, 
    on_time_weight FLOAT DEFAULT '10.0' NOT NULL, 
    task_delivery_weight FLOAT DEFAULT '30.0' NOT NULL, 
    qc_quality_weight FLOAT DEFAULT '25.0' NOT NULL, 
    ownership_weight FLOAT DEFAULT '20.0' NOT NULL, 
    late_cutoff_time VARCHAR(5) DEFAULT '08:30' NOT NULL, 
    grace_minutes INTEGER DEFAULT '0' NOT NULL, 
    working_days_mode VARCHAR(16) DEFAULT 'mon_fri' NOT NULL, 
    worklog_points FLOAT DEFAULT '0.5' NOT NULL, 
    rework_penalty_points FLOAT DEFAULT '2.0' NOT NULL, 
    grade_a_plus_min FLOAT DEFAULT '95.0' NOT NULL, 
    grade_a_min FLOAT DEFAULT '85.0' NOT NULL, 
    grade_b_min FLOAT DEFAULT '70.0' NOT NULL, 
    grade_c_min FLOAT DEFAULT '50.0' NOT NULL, 
    updated_by VARCHAR(36), 
    updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
    PRIMARY KEY (id), 
    UNIQUE (organization_id), 
    FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX ix_kpi_settings_org_id ON kpi_settings (organization_id);

UPDATE alembic_version SET version_num='0026_kpi_settings_table' WHERE alembic_version.version_num = '0025_user_profile_ext';

-- Running upgrade 0026_kpi_settings_table -> 0027_qc_formula_settings

CREATE TABLE qc_formula_settings (
    id VARCHAR(36) NOT NULL, 
    organization_id VARCHAR(36), 
    name VARCHAR(160) DEFAULT 'QUADE QC Formula v1' NOT NULL, 
    basic_categories_json TEXT DEFAULT '["rfi_conflict_errors","drawing_mismatch_errors"]' NOT NULL, 
    basic_weight FLOAT DEFAULT '1.0' NOT NULL, 
    critical_weight FLOAT DEFAULT '3.0' NOT NULL, 
    density_method VARCHAR(32) DEFAULT 'standard' NOT NULL, 
    density_scale_max FLOAT DEFAULT '4.0' NOT NULL, 
    decimal_precision INTEGER DEFAULT '2' NOT NULL, 
    a_plus_max FLOAT DEFAULT '0.5' NOT NULL, 
    a_max FLOAT DEFAULT '1.0' NOT NULL, 
    b_max FLOAT DEFAULT '2.0' NOT NULL, 
    c_max FLOAT DEFAULT '4.0' NOT NULL, 
    grade_score_map_json TEXT DEFAULT '{"A+":100,"A":90,"B":75,"C":55,"D":35}' NOT NULL, 
    project_agg_method VARCHAR(32) DEFAULT 'equal_average' NOT NULL, 
    revision_month_rule VARCHAR(32) DEFAULT 'latest_approved' NOT NULL, 
    reason TEXT, 
    updated_by VARCHAR(36), 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(updated_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX ix_qc_formula_settings_org ON qc_formula_settings (organization_id);

UPDATE alembic_version SET version_num='0027_qc_formula_settings' WHERE alembic_version.version_num = '0026_kpi_settings_table';

-- Running upgrade 0027_qc_formula_settings -> 0028_quade_assist_tables

CREATE TABLE assistant_conversations (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    title VARCHAR(160) DEFAULT 'New chat' NOT NULL, 
    language VARCHAR(8) DEFAULT 'en' NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_assistant_conv_user ON assistant_conversations (user_id);

CREATE TABLE assistant_messages (
    id VARCHAR(36) NOT NULL, 
    conversation_id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    role VARCHAR(16) NOT NULL, 
    content TEXT NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(conversation_id) REFERENCES assistant_conversations (id) ON DELETE CASCADE, 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_assistant_msg_conv ON assistant_messages (conversation_id);

CREATE INDEX ix_assistant_msg_user ON assistant_messages (user_id);

CREATE TABLE assistant_documents (
    id VARCHAR(36) NOT NULL, 
    created_by VARCHAR(36) NOT NULL, 
    filename VARCHAR(255) NOT NULL, 
    file_type VARCHAR(16) NOT NULL, 
    extracted_text TEXT NOT NULL, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_assistant_doc_user ON assistant_documents (created_by);

UPDATE alembic_version SET version_num='0028_quade_assist_tables' WHERE alembic_version.version_num = '0027_qc_formula_settings';

-- Running upgrade 0028_quade_assist_tables -> 0029_worklog_sheets_and_pm

CREATE TABLE worklog_plans (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    plan_date DATE NOT NULL, 
    status VARCHAR(20) DEFAULT 'draft' NOT NULL, 
    rows_json TEXT DEFAULT '[]' NOT NULL, 
    energy VARCHAR(24), 
    submitted_at TIMESTAMP WITHOUT TIME ZONE, 
    pulse_sent_at TIMESTAMP WITHOUT TIME ZONE, 
    ack_by VARCHAR(36), 
    ack_at TIMESTAMP WITHOUT TIME ZONE, 
    ack_comment VARCHAR(240), 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    CONSTRAINT uq_worklog_plan_user_date UNIQUE (user_id, plan_date), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(ack_by) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_worklog_plans_user_date ON worklog_plans (user_id, plan_date);

CREATE TABLE pm_worklog_entries (
    id VARCHAR(36) NOT NULL, 
    user_id VARCHAR(36) NOT NULL, 
    work_date DATE NOT NULL, 
    project_id VARCHAR(36), 
    project_name VARCHAR(200), 
    activity VARCHAR(200) NOT NULL, 
    description TEXT NOT NULL, 
    estimated_hours FLOAT DEFAULT '1.0' NOT NULL, 
    actual_hours FLOAT DEFAULT '0.0' NOT NULL, 
    status VARCHAR(24) DEFAULT 'planned' NOT NULL, 
    blockers TEXT, 
    created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    updated_at TIMESTAMP WITHOUT TIME ZONE DEFAULT now() NOT NULL, 
    PRIMARY KEY (id), 
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
    FOREIGN KEY(project_id) REFERENCES projects (id) ON DELETE SET NULL
);

CREATE INDEX ix_pm_worklog_user_date ON pm_worklog_entries (user_id, work_date);

UPDATE alembic_version SET version_num='0029_worklog_sheets_and_pm' WHERE alembic_version.version_num = '0028_quade_assist_tables';

-- Running upgrade 0029_worklog_sheets_and_pm -> 0030_user_must_change_password

ALTER TABLE users ADD COLUMN must_change_password BOOLEAN DEFAULT false NOT NULL;

UPDATE alembic_version SET version_num='0030_user_must_change_password' WHERE alembic_version.version_num = '0029_worklog_sheets_and_pm';

-- Running upgrade 0030_user_must_change_password -> 0031_attendance_location_names

ALTER TABLE attendance_logs ADD COLUMN check_in_location VARCHAR(255);

ALTER TABLE attendance_logs ADD COLUMN check_out_location VARCHAR(255);

UPDATE alembic_version SET version_num='0031_attendance_location_names' WHERE alembic_version.version_num = '0030_user_must_change_password';

COMMIT;

