# Insight-Ink

An Express + EJS + MongoDB blog platform with JWT cookie authentication, post interactions (likes/comments/replies), notifications, and an admin/super-admin portal.

---

## Features

- **Authentication** (JWT stored in an **httpOnly cookie**)
  - Register / Login / Logout
  - Forgot password with single-use, 15-minute email reset links
  - Protected HTML pages: **Profile**, **Inbox**, **Write**, **Edit**
  - Role-based access: `user`, `admin`, `superadmin`
- **Posts**
  - Create, read, edit, delete
  - **Like** / **Comment** / **Reply**
  - Public endpoints for viewing posts
- **Notifications**
  - Create notifications for certain admin actions (e.g., deletions, promotions)
  - Inbox UI + API endpoints
- **Activity logging**
  - Records page views and important user actions to `ActivityLog`
- **Administration workspace**
  - Platform overview with seven-day member and story activity
  - Searchable, paginated member directory and CSV export
  - Suspend and reactivate accounts, with session-level enforcement
  - Super-admin-only role promotion and demotion
  - Story publishing controls and comment moderation
  - Searchable audit log and group announcements
  - Separate administrator and super-administrator permissions

---

## Tech stack

- Node.js
- Express
- EJS
- MongoDB + Mongoose
- JWT (cookie-based)
- Nodemailer (SMTP)

---

## Project structure (high level)

- `server.js` - app bootstrap, middleware, routes
- `config/`
  - `db.js` - MongoDB connection
  - `mailer.js` - Nodemailer transporter
- `controllers/`
  - `authController.js` - auth + renders
  - `postController.js` - posts + interactions
  - `notificationController.js` - inbox endpoints
  - `adminController.js` - super-admin portal
  - `mailController.js` - contact email endpoint
- `middleware/`
  - `auth.js` - `protect` and `authorize`
  - `activity.js` - page view tracking
- `routes/` - route wiring
- `views/` - EJS templates
- `models/` - Mongoose models

---

## Environment variables (.env)

Create a `.env` file in the project root.

```bash
# Server
PORT=5000
NODE_ENV=development

# MongoDB
MONGO_URI=mongodb://127.0.0.1:27017/insight-ink

# JWT
JWT_SECRET=change-me-to-a-long-random-string
JWT_EXPIRE=30d
JWT_COOKIE_EXPIRE=30

# Public app URL (used to build password reset links)
APP_URL=https://your-production-domain.example

# SMTP (used for password recovery, admin notices and contact form emails)
SMTP_HOST=smtp.your-provider.com
SMTP_PORT=587
SMTP_SECURE=false   # set true if using port 465
SMTP_USER=your-smtp-username
SMTP_PASS=your-smtp-password

# Mail routing
SMTP_FROM=your-from-email
MAIL_TO=destination-email-or-inbox
```

Notes:
- If SMTP variables are not configured, password-reset emails cannot be sent, but the app can still run.
- Set `APP_URL` to the public production origin so reset links point to the correct site. Vercel's `VERCEL_URL` is used as a fallback.
- Reset tokens are stored as SHA-256 hashes, expire after 15 minutes, and are invalidated after one use. Resetting a password also invalidates older JWT sessions.
- JWT is stored in a cookie named **`token`**.

---

## Installation

```bash
npm install
```

---

## Running the app

### Development

```bash
npm run dev
```

### Production

```bash
npm start
```

---

## API endpoints

### Auth

- `POST /api/register` - `{ name, email, password }`
- `POST /api/login` - `{ email, password }`
- `POST /api/forgot-password` - `{ email }`
- `POST /api/reset-password` - `{ token, password, confirmPassword }`
- `GET /logout` - clears `token` cookie (HTML redirect to `/login`)
- `PUT /api/profile` - update profile (multipart/form-data or JSON)

### Posts

Protected (requires auth):
- `POST /api/posts`
- `PUT /api/posts/:id`
- `DELETE /api/posts/:id`
- `POST /api/posts/:id/like`
- `POST /api/posts/:id/comment`
- `PUT /api/posts/:id/comment/:commentId`
- `DELETE /api/posts/:id/comment/:commentId`
- `POST /api/posts/:id/reply`

Public:
- `GET /api/posts`
- `GET /api/posts/:id`

### Notifications

Protected (requires auth):
- `GET /api/notifications` - latest notifications (JSON)
- `PUT /api/notifications/:id/read` - marks as read

### Mail (contact)

- `POST /api/mail/send`
  - body: `{ name, email, subject, message }`

### Admin / Super-admin

All routes below require an authenticated admin or super-admin session unless marked super-admin only.

- `GET /super-admin` - administration workspace
- `GET /super-admin/api/users` - paginated and searchable member directory
- `GET /super-admin/api/posts` - paginated story directory
- `GET /super-admin/api/activity` - searchable activity log
- `GET /super-admin/api/posts/:id/comments` - comments for a story
- `GET /super-admin/export/users.csv` - export member directory
- `POST /super-admin/users/:id/status` - suspend or reactivate an account
- `POST /super-admin/posts/:id/moderate` - publish or unpublish a story
- `DELETE /super-admin/posts/:id/comments/:commentId` - remove a comment
- **Super-admin only:** `POST /super-admin/users/:id/role` - promote or demote an admin
- **Super-admin only:** `POST /super-admin/users/:id/notice` - send a notice to one member
- **Super-admin only:** `POST /super-admin/group-notice` - send an announcement to a member group

---

## HTML routes

These routes render EJS views:

- `GET /` - posts list
- `GET /login` - login page
- `GET /register` - register page
- `GET /forgot-password` - request a password reset email
- `GET /reset-password/:token` - choose a new password
- `GET /profile` - protected
- `GET /inbox` - protected notifications
- `GET /post/:id` - single post
- `GET /write` - protected write page
- `GET /edit/:id` - protected edit page
- `GET /super-admin` - super-admin portal

---

## Testing / smoke harness

A deep smoke test harness exists at:

- `test_harness/runDeepTest.js`

Usage:

```bash
# ensure the server is running and env vars are set
node test_harness/runDeepTest.js
```

This harness performs:
- basic HTML render checks
- auth flow checks
- post CRUD-ish API flow checks
- notifications/inbox checks
- outputs `deep_test_report.json` (or `DEEP_TEST_REPORT_PATH` if set)

---

## Security notes

- JWT verification is done via `JWT_SECRET`.
- `token` cookie is configured as `httpOnly`.
- `authorize()` protects admin routes; role changes and group announcements are limited to super admins.
- Suspended accounts are blocked from login and protected requests.

---

## Author

- **faith tolu**

