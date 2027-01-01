export function getGoogleAuthErrorMessage(code: string, isZh: boolean): string {
  switch (code) {
    case 'google_cancelled':
      return isZh ? '已取消 Google 登录。' : 'Google sign-in was cancelled.';
    case 'google_email_unverified':
      return isZh
        ? '该 Google 账号邮箱尚未验证，无法用于登录。请先在 Google 验证邮箱或改用邮箱验证码登录。'
        : 'This Google account email is not verified. Please verify it with Google or use an email code instead.';
    case 'oauth_state_invalid':
      return isZh
        ? '登录状态已过期或校验失败，请重新点击 Google 登录。'
        : 'Your sign-in session expired or could not be verified. Please try Google sign-in again.';
    case 'google_not_configured':
      return isZh
        ? '当前环境暂未启用 Google 登录，请使用邮箱验证码登录。'
        : 'Google sign-in is not configured in this environment. Please use an email code.';
    case 'google_token_exchange_failed':
      return isZh
        ? '连接 Google 验证失败，请稍后重试。'
        : 'Could not complete sign-in with Google. Please try again.';
    case 'google_token_invalid':
      return isZh
        ? 'Google 身份令牌校验失败，请重新登录。'
        : 'Google identity verification failed. Please try again.';
    case 'rate_limited':
      return isZh
        ? '登录请求过于频繁，请稍后再试。'
        : 'Too many sign-in attempts. Please wait a moment and try again.';
    case 'google_oauth_failed':
    default:
      return isZh
        ? 'Google 登录未能完成，请重试或改用邮箱验证码登录。'
        : 'Google sign-in could not be completed. Please try again or use an email code.';
  }
}
