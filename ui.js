export function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

export function button(content, action, className) {
  const node = element('button', content, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function notice(message = '', retry) {
  const status = document.querySelector('#notice');
  const retryButton = document.querySelector('#retry');
  status.textContent = message;
  status.hidden = !message;
  retryButton.hidden = !retry;
  retryButton.onclick = retry ?? null;
}

export function tokenCard([name, description], className) {
  const card = element('article', undefined, 'token result ' + className);
  card.append(element('h3', name), element('p', description));
  return card;
}
