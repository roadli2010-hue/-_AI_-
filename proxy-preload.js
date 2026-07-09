const { HttpsProxyAgent } = require('https-proxy-agent');
const http = require('http');
const https = require('https');

const PROXY_URL = 'http://127.0.0.1:18080';
const agent = new HttpsProxyAgent(PROXY_URL);
https.globalAgent = agent;
http.globalAgent = new HttpsProxyAgent(PROXY_URL);
