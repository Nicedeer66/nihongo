// 记住在网站里走过的页面，好让返回按钮回到上一页，而不是固定跳到某个页面。
const trail = [];

// 每次页面地址变化时调用。回到了上一个地址就当作“后退”，否则当作前进到新页面。
export function noteHash(hash) {
  const h = hash || '#today';
  if (trail.length > 1 && trail[trail.length - 2] === h) trail.pop();
  else if (trail[trail.length - 1] !== h) trail.push(h);
}

export function canGoBack() {
  return trail.length > 1;
}
