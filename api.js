// 知命 · 前端 API 封装
// 通过 fetch 调用后端，自动注入 JWT
(function (global) {
  // 端口 3000 同源访问；如部署到不同域可通过 window.API_BASE 覆盖
  const BASE = global.API_BASE || '';
  const TOKEN_KEY = 'zhiming_token';
  const USER_KEY = 'zhiming_user';

  function getToken() { return localStorage.getItem(TOKEN_KEY); }
  function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }
  function getStoredUser() { try { return JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) { return null; } }
  function setStoredUser(u) { if (u) localStorage.setItem(USER_KEY, JSON.stringify(u)); else localStorage.removeItem(USER_KEY); }

  async function request(path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    const token = getToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;
    let resp;
    try {
      resp = await fetch(BASE + path, Object.assign({ method: options.method || 'GET', headers }, options.body ? { body: JSON.stringify(options.body) } : {}));
    } catch (e) {
      throw new Error('网络错误，无法连接服务器（' + BASE + '）');
    }
    let data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) {
      const msg = (data && data.error) || ('请求失败 ' + resp.status);
      const err = new Error(msg);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  const API = {
    BASE,
    getToken,
    getStoredUser,
    setStoredUser,

    async sendCode(phone) {
      return request('/api/auth/send-code', { method: 'POST', body: { phone } });
    },

    async register(phone, code) {
      const data = await request('/api/auth/register', { method: 'POST', body: { phone, code } });
      if (data.token) { setToken(data.token); setStoredUser(data.user); }
      return data;
    },

    async login(phone, password, code) {
      const data = await request('/api/auth/login', { method: 'POST', body: { phone, password, code } });
      if (data.token) { setToken(data.token); setStoredUser(data.user); }
      return data;
    },

    async logout() {
      setToken(null);
      setStoredUser(null);
    },

    async me() {
      try {
        const data = await request('/api/auth/me');
        if (data.user) setStoredUser(data.user);
        return data;
      } catch (e) {
        setToken(null);
        setStoredUser(null);
        throw e;
      }
    },

    isLoggedIn() { return !!getToken(); },

    async saveReport(payload) {
      return request('/api/reports', { method: 'POST', body: payload });
    },

    async getReports() {
      return request('/api/reports');
    },

    async getReport(id) {
      return request('/api/reports/' + id);
    },

    async payReport(id) {
      return request('/api/reports/' + id + '/pay', { method: 'POST' });
    }
  };

  global.API = API;
})(window);
