# Team Connect Setup Guide (Chat + LiveKit Audio/Video Calls)

## Overview
**Team Connect** provides internal team messaging (Group Channels + Direct Messages) and real-time **LiveKit Audio/Video Calls** for all internal QUADE CONNECT employee roles (`CLIENT` is strictly blocked on both UI and API).

## Key Files
- **Database Model**: `backend/app/models/hr_social.py` (`TeamMessage` → `team_messages`)
- **Migration**: `backend/alembic/versions/0019_team_messages_table.py`
- **Chat Router**: `backend/app/api/v1/endpoints/team_connect.py`
  - `GET /api/v1/chat/users`
  - `GET /api/v1/chat/threads` (`# General`, `# Engineering`, `# QC Updates`, + DMs)
  - `GET /api/v1/chat/messages/{thread_id}`
  - `POST /api/v1/chat/messages`
- **Calls Router (Redis-backed signaling)**: `backend/app/api/v1/endpoints/chat_calls.py`
  - `POST /api/v1/chat/calls/token` (mints 2-hour LiveKit JWT with `room_join=True`)
  - `GET /api/v1/chat/calls/incoming`
  - `POST /api/v1/chat/calls/{call_id}/status`
- **Frontend UI**:
  - `frontend/src/pages/collaboration/TeamConnectPage.tsx` (route `/dashboard/collaboration/team-connect`)
  - `frontend/src/components/CallModal.tsx` (dark-themed `<LiveKitRoom>`, `<VideoConference />`, `<ControlBar />`, `<audio>` ringtone)
  - `frontend/src/lib/api.ts` (`teamChatAPI`, `chatCallsAPI`)

## Environment Setup
### Backend (`backend/.env`)
```env
LIVEKIT_URL=wss://<your-project>.livekit.cloud
LIVEKIT_API_KEY=<your-livekit-api-key>
LIVEKIT_API_SECRET=<your-livekit-api-secret>
```
> Keep `LIVEKIT_API_SECRET` strictly server-side (`backend/.env` or AWS Secrets Manager).

### Frontend (`frontend/.env`)
```env
VITE_LIVEKIT_URL=wss://<your-project>.livekit.cloud
```

## Installation & Run
```powershell
# 1. Backend dependencies & migrations
cd backend
pip install -r requirements.txt
python -m alembic upgrade head
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload

# 2. Frontend dependencies & dev server
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 3000
```

## Verification Tests
```powershell
# Backend tests
cd backend
python -m pytest tests/test_phase4_collaboration.py tests/test_phase11_livekit_calls.py tests/test_phase14_common_features_rbac.py -v

# Frontend typecheck
cd frontend
npx tsc --noEmit
```
