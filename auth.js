(() => {
  const domain = 'https://us-east-2fds4xvvpd.auth.us-east-2.amazoncognito.com';
  const issuer = 'https://cognito-idp.us-east-2.amazonaws.com/us-east-2_FDs4xvVPd';
  const clientId = '794vdm4kmat5flc9bahnveqfa2';
  const callback = 'https://main.dcwpyb9o3bkrq.amplifyapp.com/';
  const pendingKey = 'ff.cognito.pending';
  const sessionKey = 'ff.cognito.session';
  const signIn = document.querySelector('#account-sign-in');
  const signOut = document.querySelector('#account-sign-out');
  const user = document.querySelector('#account-user');
  const error = document.querySelector('#account-error');

  function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function randomValue() {
    return base64url(crypto.getRandomValues(new Uint8Array(32)));
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  function showSession() {
    let session = null;
    try { session = JSON.parse(sessionStorage.getItem(sessionKey) || 'null'); } catch { /* stale session */ }
    const active = Boolean(session && typeof session.email === 'string' &&
      typeof session.accessToken === 'string' && session.accessToken &&
      Number.isFinite(session.expires) && session.expires > Date.now());
    if (!active) sessionStorage.removeItem(sessionKey);
    user.textContent = active ? 'Signed in as ' + session.email : '';
    user.hidden = signOut.hidden = !active;
    signIn.hidden = Boolean(active);
    if (active) setTimeout(showSession, session.expires - Date.now() + 50);
  }

  signIn.addEventListener('click', async () => {
    signIn.disabled = true;
    error.hidden = true;
    try {
      const pending = { verifier: randomValue(), state: randomValue(), nonce: randomValue() };
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.verifier));
      sessionStorage.setItem(pendingKey, JSON.stringify(pending));
      const query = new URLSearchParams({
        client_id: clientId, response_type: 'code', redirect_uri: callback,
        scope: 'openid email', state: pending.state, nonce: pending.nonce,
        code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(digest))
      });
      location.assign(domain + '/oauth2/authorize?' + query);
    } catch {
      showError('Could not start sign-in. Please try again.');
      signIn.disabled = false;
    }
  });

  signOut.addEventListener('click', () => {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(pendingKey);
    showSession();
    const query = new URLSearchParams({ client_id: clientId, logout_uri: callback });
    location.assign(domain + '/logout?' + query);
  });

  async function completeSignIn() {
    const url = new URL(location.href);
    if (!url.searchParams.has('code') && !url.searchParams.has('error')) return;
    const params = new URLSearchParams(url.search);
    for (const key of ['code', 'state', 'error', 'error_description']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
    const pending = JSON.parse(sessionStorage.getItem(pendingKey));
    sessionStorage.removeItem(pendingKey);
    if (!pending || params.get('state') !== pending.state || !params.get('code')) {
      throw new Error('Invalid authorization response');
    }
    const response = await fetch(domain + '/oauth2/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: clientId, redirect_uri: callback,
        code: params.get('code'), code_verifier: pending.verifier
      })
    });
    if (!response.ok) throw new Error('Token exchange failed');
    const tokens = await response.json();
    // The ID token comes directly from the configured issuer's HTTPS token endpoint.
    const payload = tokens.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(payload), ch => ch.charCodeAt(0))));
    if (claims.iss !== issuer || claims.aud !== clientId || claims.token_use !== 'id' ||
        claims.nonce !== pending.nonce || !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now() ||
        typeof claims.email !== 'string' || claims.email_verified !== true) {
      throw new Error('Invalid identity claims');
    }
    if (typeof tokens.access_token !== 'string' || !tokens.access_token ||
        !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) {
      throw new Error('Invalid access token response');
    }
    // Decode only to check expected Cognito access-token claims. JWT signature
    // verification and authorization are performed by API Gateway, not here.
    const accessPart = tokens.access_token.split('.')[1];
    if (!accessPart) throw new Error('Invalid access token');
    const accessPayload = accessPart.replace(/-/g, '+').replace(/_/g, '/');
    const accessClaims = JSON.parse(new TextDecoder().decode(
      Uint8Array.from(atob(accessPayload), ch => ch.charCodeAt(0))));
    if (accessClaims.iss !== issuer || accessClaims.client_id !== clientId ||
        accessClaims.token_use !== 'access' ||
        !Number.isFinite(accessClaims.exp) || accessClaims.exp * 1000 <= Date.now()) {
      throw new Error('Unexpected access token claims');
    }
    sessionStorage.setItem(sessionKey, JSON.stringify({
      email: claims.email,
      expires: Math.min(claims.exp * 1000, accessClaims.exp * 1000,
        Date.now() + tokens.expires_in * 1000),
      accessToken: tokens.access_token
    }));
  }

  signIn.disabled = true;
  completeSignIn()
    .catch(() => showError('Sign-in could not be completed. Start again with the sign-in button.'))
    .finally(() => {
      signIn.disabled = false;
      showSession();
    });
})();
