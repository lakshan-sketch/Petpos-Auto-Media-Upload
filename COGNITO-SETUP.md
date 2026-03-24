# AWS Cognito Setup Guide — Service Account User Auth

This guide explains how to configure AWS Cognito so that **Auto-Img** can securely call **Petpos** APIs using a dedicated service account user.

---

## Why User Auth Instead of M2M?

The Petpos backend validates the **user identity** embedded in the Cognito token. An M2M `access_token` (from client credentials) does not carry user claims, so Petpos returns `"cannot find user on database"`.

The solution: create a **dedicated service user** in Cognito and authenticate with username + password via the AWS SDK. This produces an **IdToken** that contains user identity, which Petpos can validate.

---

## How It Works

```
Auto-Img                   AWS Cognito                   Petpos API
   │                            │                            │
   │  1. InitiateAuth           │                            │
   │  (username + password)     │                            │
   │ ──────────────────────►    │                            │
   │                            │                            │
   │  2. Return IdToken +       │                            │
   │     AccessToken +          │                            │
   │     RefreshToken           │                            │
   │ ◄──────────────────────    │                            │
   │                            │                            │
   │  3. Call API with          │                            │
   │     Bearer <IdToken>       │                            │
   │ ─────────────────────────────────────────────────────►  │
   │                            │                            │
   │  4. Petpos validates IdToken with Cognito               │
   │ ◄─────────────────────────────────────────────────────  │
   │                            │                            │
   │  ... token expires ...     │                            │
   │                            │                            │
   │  5. Refresh (no password)  │                            │
   │ ──────────────────────►    │                            │
   │  6. New tokens returned    │                            │
   │ ◄──────────────────────    │                            │
```

**Key difference from M2M**: Tokens are tied to a real Cognito user, so Petpos sees a valid user identity.

---

## Step-by-Step Setup

### Step 1: Create a Service Account User in Cognito

1. Go to **AWS Console → Cognito → Manage User Pools → Your Pool**
2. In the left sidebar: **General settings → Users and groups**
3. Click **Create user**
4. Fill in:
   - **Username**: `auto-img-service` (or any descriptive name)
   - **Temporary password**: set a strong password
   - **Phone / Email**: enter an email (can use a team/service email)
   - Uncheck "Send an invitation to this new user?"
   - Check "Mark email as verified"
5. Click **Create user**

> **Important**: The user will be in `FORCE_CHANGE_PASSWORD` state. You must sign in once to set the permanent password (see Step 3 below).

---

### Step 2: Ensure App Client Allows Password Auth

1. In the left sidebar: **General settings → App clients**
2. Find your app client (or create one)
3. Click **Show Details**
4. Under **Auth Flows Configuration**, ensure these are checked:
   - **ALLOW_USER_PASSWORD_AUTH** (required)
   - **ALLOW_REFRESH_TOKEN_AUTH** (required for token refresh)
5. Note your **App client id** and **App client secret**

---

### Step 3: Set Permanent Password (One-Time)

New Cognito users are created with status `FORCE_CHANGE_PASSWORD`. You need to confirm the user and set the permanent password.

**Option A — AWS CLI (recommended):**

```bash
aws cognito-idp admin-set-user-password \
  --user-pool-id us-east-1_XXXXXXXXX \
  --username auto-img-service \
  --password "YourSecureP@ssw0rd!" \
  --permanent
```

**Option B — AWS Console:**

1. Go to **Users and groups** → click the user
2. Click **"Enable user"** if disabled
3. Use the AWS CLI command above if the console doesn't allow password reset

After this, the user status should be `CONFIRMED`.

---

### Step 4: Find Required Values

| Value | Where to find |
|---|---|
| `COGNITO_REGION` | Your AWS region, e.g. `us-east-1` |
| `COGNITO_USER_POOL_ID` | Left sidebar → **General settings** → Pool Id |
| `COGNITO_CLIENT_ID` | Left sidebar → **General settings → App clients** → App client id |
| `COGNITO_CLIENT_SECRET` | Same page → click "Show Details" → App client secret |
| `COGNITO_USERNAME` | The username you created in Step 1 |
| `COGNITO_PASSWORD` | The permanent password you set in Step 3 |

---

### Step 5: Configure `.env`

```
COGNITO_REGION=us-east-1
COGNITO_USER_POOL_ID=us-east-1_XXXXXXXXX
COGNITO_CLIENT_ID=7l7enn1ufuateplrcsqvbd7p5b
COGNITO_CLIENT_SECRET=1nqkkg8iki28dto4pk4knqs85eob2ej4vvefm9et49841gccii3a
COGNITO_USERNAME=auto-img-service
COGNITO_PASSWORD=YourSecureP@ssw0rd!
```

> **Never commit `.env` to git** — it is already in `.gitignore`.

---

### Step 6: Test Manually (Optional)

Use the AWS CLI to verify the credentials work:

```bash
aws cognito-idp initiate-auth \
  --auth-flow USER_PASSWORD_AUTH \
  --client-id YOUR_CLIENT_ID \
  --auth-parameters USERNAME=auto-img-service,PASSWORD=YourSecureP@ssw0rd! \
  --region us-east-1
```

> If your app client has a secret, you also need `SECRET_HASH` (a HMAC-SHA256). The Auto-Img app computes this automatically.

Expected response contains `IdToken`, `AccessToken`, and `RefreshToken`.

---

## How Auto-Img Uses the Token

### Token flow in code

```
1. You call:  POST http://localhost:6000/api/pet/verify/29986-AH

2. PetposService needs to call Petpos API
   → asks CognitoService for an IdToken

3. CognitoService checks:
   → Is there a cached IdToken that hasn't expired?
   → YES: return cached token (no network call)
   → NO:  Is there a RefreshToken?
          → YES: use RefreshToken to get new tokens (no password sent)
          → NO:  authenticate with username + password
   → Cache all tokens for reuse

4. PetposService sends request to Petpos:
   POST https://api-staging/core/medicalrecord/findPetById
   Headers:
     Authorization: Bearer eyJraWQiOiJ...  (IdToken)
     Content-Type: application/json
   Body:
     {"pet_id": "29986-AH"}

5. Petpos validates the IdToken → finds the user → processes request
```

### Token lifecycle

- **IdToken** expires in **1 hour** (default Cognito setting)
- **RefreshToken** expires in **30 days** (configurable)
- The app refreshes tokens **60 seconds before expiry** — no interruptions
- If refresh fails (e.g. token revoked), it falls back to full re-authentication

---

## Troubleshooting

### Error: `NotAuthorizedException: Incorrect username or password`

- Verify `COGNITO_USERNAME` and `COGNITO_PASSWORD` in `.env`
- Ensure the user status is `CONFIRMED` (not `FORCE_CHANGE_PASSWORD`)
- Run Step 3 above if needed

### Error: `NotAuthorizedException: Unable to verify secret hash`

- Your app client has a secret enabled — this is handled automatically by the code
- Verify `COGNITO_CLIENT_SECRET` is correct in `.env`

### Error: `InvalidParameterException: USER_PASSWORD_AUTH flow not enabled`

- Go to App client settings → enable `ALLOW_USER_PASSWORD_AUTH`
- See Step 2 above

### Error: `401 — cannot find user on database` from Petpos

- The service user must also exist in the **Petpos database**
- Ask your Petpos admin to create a matching user record for `auto-img-service`

### How to debug

1. Start the server: `node src/index.js`
2. Call: `POST http://localhost:6000/api/pet/verify/29986-AH`
3. Check logs for:
   - `[CognitoService]` — authentication status, token preview, refresh events
   - `[PetposService]` — request URL, response status

### Inspect token contents

Paste your `IdToken` into [https://jwt.io](https://jwt.io) and check:

- `sub` — unique user ID
- `email` — service user email
- `cognito:username` — should match your service username
- `token_use` — should be `id`
- `iss` — should be `https://cognito-idp.<region>.amazonaws.com/<pool-id>`

---

## Security Best Practices

| Practice | Status |
|---|---|
| `.env` excluded from git | `.gitignore` ✓ |
| Tokens never fully logged | Only first 20 + last 10 chars ✓ |
| Refresh tokens used (password not resent each time) | ✓ |
| SECRET_HASH computed for app clients with secrets | ✓ |
| Fallback from refresh → full auth on failure | ✓ |

### Production Recommendations

For production, move credentials out of `.env` files:

1. **AWS Secrets Manager** — store username/password as a secret, fetch at startup
2. **AWS Systems Manager Parameter Store** — store as SecureString parameters
3. **Environment variables injected by CI/CD** — set in Elastic Beanstalk environment configuration
4. **Never hardcode credentials** in source code or Docker images
