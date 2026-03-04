import { describe, it, expect } from 'vitest';
import i18n from './i18n';
import zh from './zh/translation.json';
import en from './en/translation.json';

describe('登录页标题', () => {
  it('中文是「登录 Loftroom」，不再插入介词「的」', async () => {
    await i18n.changeLanguage('zh');
    expect(i18n.t('signInTitle', { name: 'Loftroom' })).toBe('登录 Loftroom');
    expect(i18n.t('signUpTitle', { name: 'Loftroom' })).toBe('注册 Loftroom');
    expect(zh).not.toHaveProperty('to');
  });

  it('英文保留 to / for', async () => {
    await i18n.changeLanguage('en');
    expect(i18n.t('signInTitle', { name: 'Loftroom' })).toBe('Sign in to Loftroom');
    expect(i18n.t('signUpTitle', { name: 'Loftroom' })).toBe('Sign up for Loftroom');
    expect(en).not.toHaveProperty('to');
  });
});

describe('404 文案', () => {
  it('中英文都有译文，页面不会露出 key', () => {
    expect(zh.pageNotFound).toBe('页面不存在');
    expect(zh.backToHome).toBe('返回首页');
    expect(en.pageNotFound).toBe('Page not found');
    expect(en.backToHome).toBe('Back to home');
  });
});
