/**
 * AXMail —— 网站统一的邮件发送模块（基于 EmailJS）
 *
 * 为什么不用 EmailJS 的 SDK（email.min.js）？
 *  1. SDK 托管在 cdn.jsdelivr.net，国内网络经常加载失败；一旦加载失败，
 *     页面里的 emailjs 变量不存在，点击发送会直接报错、页面卡在「发送中…」。
 *  2. SDK 把服务器返回的真实错误信息藏起来了，页面上只能看到笼统的「发送失败」。
 *  这里直接调用 EmailJS 官方 REST 接口（SDK 内部做的也是同样的事），不依赖任何外部脚本，
 *  并且把服务器返回的状态码和原因翻译成人能看懂的提示。
 *
 * 用法：
 *   AXMail.send('contact', { name: '张三', message: '你好' })
 *     .then(function () { 成功 })
 *     .catch(function (err) { alert(AXMail.format(err)); });
 *
 * 想看技术细节：在页面地址后加 ?debug=1，错误提示里会附带 EmailJS 返回的原文。
 */
(function (global) {
  'use strict';

  // ===== 配置（来自 EmailJS 后台）=====
  var CONFIG = {
    endpoint: 'https://api.emailjs.com/api/v1.0/email/send',
    publicKey: '9mFxGUlwnnrz5WbL7',      // 公钥（旧称 User ID），本来就是公开的，可以放在前端
    serviceId: 'service_6q2tc8m',        // 邮件服务 ID
    templates: {
      contact: 'template_4wq6nho',       // 「联系我们」模板
      order: 'template_npq8364'          // 「在线订购」模板
    },
    toEmail: 'iqinzhe@gmail.com',        // 收件邮箱（同时作为 to_email 变量传给模板）
    timeoutMs: 15000                     // 超过 15 秒视为网络超时
  };

  // 是否开启调试：地址里带 ?debug=1
  var DEBUG = /[?&]debug=1(&|$)/.test(global.location.search);

  /** 生成统一格式的错误对象 */
  function makeError(status, detail, timedOut) {
    var err = new Error('AXMail ' + status + ': ' + detail);
    err.axMail = true;
    err.status = status;
    err.detail = String(detail || '');
    err.userMessage = explain(status, err.detail, timedOut);
    return err;
  }

  /** 把 EmailJS 返回的状态码 + 原文，翻译成中文说明 */
  function explain(status, detail, timedOut) {
    var t = String(detail || '').toLowerCase();

    if (status === 0) {
      return timedOut
        ? '网络超时，请检查网络后重试。'
        : '无法连接邮件服务（网络异常或被拦截），请检查网络后重试。';
    }
    if (t.indexOf('public key') > -1 || t.indexOf('user id') > -1 || t.indexOf('user_id') > -1) {
      return '邮件服务的公钥（User ID）无效，请联系网站管理员。';
    }
    if (t.indexOf('template') > -1 && t.indexOf('not found') > -1) {
      return '邮件模板 ID 不存在，请联系网站管理员。';
    }
    if (t.indexOf('service') > -1 && t.indexOf('not found') > -1) {
      return '邮件服务 ID 不存在，请联系网站管理员。';
    }
    if (t.indexOf('recipient') > -1) {
      return '收件人地址为空：管理员需要在 EmailJS 模板的「To Email」里填写收件邮箱。';
    }
    if (t.indexOf('non-browser') > -1) {
      return 'EmailJS 账号禁止了接口调用，请管理员在 EmailJS 后台 Account → Security 中检查设置。';
    }
    if (status === 412 || t.indexOf('insufficient authentication') > -1 || t.indexOf('invalid grant') > -1 ||
        t.indexOf('authentication') > -1 || t.indexOf('smtp') > -1 || t.indexOf('gmail_api') > -1) {
      return '邮件服务的登录授权已失效或权限不足（Gmail 需重新连接；QQ 邮箱要用「授权码」而不是登录密码），请联系网站管理员。';
    }
    if (status === 429) {
      return '提交过于频繁，请稍后再试。';
    }
    if (status === 400) {
      return '提交的数据不符合邮件模板要求，请检查填写内容后重试。';
    }
    if (status === 401 || status === 403) {
      return '邮件服务拒绝了本次请求，请联系网站管理员。';
    }
    if (status >= 500) {
      return '邮件服务暂时不可用，请稍后再试。';
    }
    return '发送失败，请稍后再试。';
  }

  /**
   * 发送邮件
   * @param {'contact'|'order'} kind  使用哪个模板
   * @param {Object} params           模板变量（与 EmailJS 模板里的 {{变量}} 同名）
   * @returns {Promise}               成功 resolve，失败 reject(带 status / detail / userMessage 的 Error)
   */
  function send(kind, params) {
    var templateId = CONFIG.templates[kind];
    if (!templateId) {
      return Promise.reject(makeError(0, 'unknown template kind: ' + kind));
    }

    var templateParams = {};
    templateParams.to_email = CONFIG.toEmail;           // 模板若把收件人设为 {{to_email}}，这里提供
    for (var k in params) {
      if (Object.prototype.hasOwnProperty.call(params, k)) templateParams[k] = params[k];
    }

    var payload = {
      service_id: CONFIG.serviceId,
      template_id: templateId,
      user_id: CONFIG.publicKey,
      template_params: templateParams
    };

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timedOut = false;
    var timer = setTimeout(function () {
      timedOut = true;
      if (controller) controller.abort();
    }, CONFIG.timeoutMs);

    return fetch(CONFIG.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      return res.text().then(function (text) {
        clearTimeout(timer);
        if (res.ok) return { status: res.status, text: text };
        throw makeError(res.status, text);
      });
    }, function (netErr) {
      clearTimeout(timer);
      throw makeError(0, (netErr && netErr.message) || 'network error', timedOut);
    }).catch(function (err) {
      if (err && err.axMail) {
        console.error('[AXMail] 发送失败', err.status, err.detail);
        throw err;
      }
      console.error('[AXMail] 发送失败', err);
      throw makeError(0, (err && err.message) || 'unknown error');
    });
  }

  /** 把错误对象变成可显示的文字（?debug=1 时附带原文） */
  function format(err) {
    if (!err || !err.axMail) return '发送失败，请稍后再试。';
    var text = err.userMessage + '（错误代码 ' + err.status + '）';
    if (DEBUG) text += '\nEmailJS 返回：' + err.detail;
    return text;
  }

  global.AXMail = { send: send, format: format, config: CONFIG };
})(window);
