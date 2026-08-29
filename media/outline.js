(function() {
	const vscode = acquireVsCodeApi();
	const searchInput = document.getElementById('searchInput');
	const outlineList = document.getElementById('outlineList');
	let allItems = [];
	let filteredItems = [];
	let flatItems = [];
	let previewIndex = -1;
	let selectedIndex = -1;
	function isOutlineFocused() {
		return document.activeElement === outlineList || outlineList.contains(document.activeElement);
	}
	let lastCursorLine = -1;
	let shortcutMode = false;
	let navLockTimer = null;
	let skipNextCursorLine = false;
	let mouseDownOnList = false;
	let collapsedPaths = {};

	const toggleCase = document.getElementById('toggleCase');
	const toggleFuzzy = document.getElementById('toggleFuzzy');
	let caseSensitive = false;
	let fuzzyMatch = false;
	toggleCase.addEventListener('click', function() {
		caseSensitive = !caseSensitive;
		this.classList.toggle('active', caseSensitive);
		filterItems(searchInput.value);
		if (searchInput.value) {
			previewIndex = 0; selectedIndex = -1;
		} else {
			previewIndex = -1; selectedIndex = -1;
		}
		render();
		if (!searchInput.value) { selectByLine(lastCursorLine); }
	});
	toggleFuzzy.addEventListener('click', function() {
		fuzzyMatch = !fuzzyMatch;
		this.classList.toggle('active', fuzzyMatch);
		filterItems(searchInput.value);
		if (searchInput.value) {
			previewIndex = 0; selectedIndex = -1;
		} else {
			previewIndex = -1; selectedIndex = -1;
		}
		render();
		if (!searchInput.value) { selectByLine(lastCursorLine); }
	});

	const collapseAllBtn = document.getElementById('collapseAllBtn');
	const collapseAllIcon = collapseAllBtn ? collapseAllBtn.querySelector('.codicon') : null;
	if (collapseAllBtn) {
		collapseAllBtn.addEventListener('click', function() {
			toggleCollapseAll();
		});
	}

	function lockNav() {
		if (navLockTimer) { clearTimeout(navLockTimer); }
		navLockTimer = setTimeout(function() { navLockTimer = null; }, 300);
	}

	const SHORTCUT_KEYS = '123456789abcdefghijklmnopqrstuvwxyz';
	let shortcutMap = {};

	const kindCodicons = {
		1:'\ueb60',2:'\uea8b',3:'\uea8b',4:'\uea8b',
		5:'\ueb5b',6:'\uea8c',7:'\ueb65',8:'\ueb5f',
		9:'\uea8c',10:'\uea95',11:'\ueb61',12:'\uea8c',
		13:'\uea88',14:'\ueb5d',15:'\ueb8d',16:'\uea90',
		17:'\uea8f',18:'\uea8a',19:'\uea8b',20:'\uea93',
		21:'\uea8f',22:'\ueb5e',23:'\uea91',24:'\uea86',
		25:'\ueb64',26:'\uea92'
	};

	const kindNames = {
		1:'file',2:'module',3:'namespace',4:'package',5:'class',6:'method',
		7:'property',8:'field',9:'constructor',10:'enum',11:'interface',
		12:'function',13:'variable',14:'constant',15:'string',16:'number',
		17:'boolean',18:'array',19:'object',20:'key',21:'null',
		22:'enum-member',23:'struct',24:'event',25:'operator',26:'type-parameter'
	};

	function flattenItems(items, depth, parentPath, ignoreCollapsed) {
		depth = depth || 0;
		parentPath = parentPath || '';
		const result = [];
		for (var i = 0; i < items.length; i++) {
			var item = items[i];
			var copy = Object.assign({}, item);
			copy.depth = depth;
			copy.path = (parentPath ? parentPath + '/' : '') + item.name + '@' + item.line;
			var hasChildren = item.children && item.children.length > 0;
			copy.hasChildren = hasChildren;
			copy.collapsed = hasChildren && !ignoreCollapsed && !!collapsedPaths[copy.path];
			result.push(copy);
			if (hasChildren && !copy.collapsed) {
				var childFlat = flattenItems(item.children, depth + 1, copy.path, ignoreCollapsed);
				for (var j = 0; j < childFlat.length; j++) { result.push(childFlat[j]); }
			}
		}
		return result;
	}

	// 收集所有有子项的符号路径，用于全部折叠
	function collectCollapsePaths(items, parentPath) {
		parentPath = parentPath || '';
		for (var i = 0; i < items.length; i++) {
			var item = items[i];
			var path = (parentPath ? parentPath + '/' : '') + item.name + '@' + item.line;
			if (item.children && item.children.length > 0) {
				collapsedPaths[path] = true;
				collectCollapsePaths(item.children, path);
			}
		}
	}

	// 是否存在任一展开（未折叠）的有子项符号
	function anyExpanded(items, parentPath) {
		parentPath = parentPath || '';
		for (var i = 0; i < items.length; i++) {
			var item = items[i];
			var path = (parentPath ? parentPath + '/' : '') + item.name + '@' + item.line;
			if (item.children && item.children.length > 0) {
				if (!collapsedPaths[path]) return true;
				if (anyExpanded(item.children, path)) return true;
			}
		}
		return false;
	}

	function isAllCollapsed() {
		return !anyExpanded(allItems);
	}

	// 全部折叠 / 全部展开 切换
	function toggleCollapseAll() {
		if (isAllCollapsed()) {
			collapsedPaths = {};
		} else {
			collectCollapsePaths(allItems);
		}
		filterItems(searchInput.value);
		render();
	}

	// 根据当前状态更新按钮的图标与悬浮提示
	function updateCollapseAllBtn() {
		if (!collapseAllBtn) return;
		if (isAllCollapsed()) {
			collapseAllBtn.setAttribute('data-tooltip', '全部展开');
			if (collapseAllIcon) collapseAllIcon.textContent = '\ueb95';
		} else {
			collapseAllBtn.setAttribute('data-tooltip', '全部折叠');
			if (collapseAllIcon) collapseAllIcon.textContent = '\ueac5';
		}
	}

	function render() {
		// 保存滚动位置和焦点，防止 innerHTML 替换导致跳动
		var oldScrollTop = outlineList.scrollTop;
		if (flatItems.length === 0) {
			outlineList.innerHTML = '<div class="empty-state">未找到符号</div>';
			outlineList.scrollTop = 0;
			updateCollapseAllBtn();
			return;
		}
		var html = '';
		for (var i = 0; i < flatItems.length; i++) {
			var item = flatItems[i];
			var symClass = 'sym-' + (kindNames[item.symbolKind] || 'variable');
			var codiconChar = kindCodicons[item.symbolKind] || '\ueb63';
			var indent = item.depth * 16;
			var isPreview = i === previewIndex;
			var isSelected = i === selectedIndex;
			var cls = 'outline-item';
			if (isSelected) {
				cls += ' selected';
				if (!isOutlineFocused()) { cls += ' unfocused'; }
			}
			if (isPreview) { cls += ' preview'; }
			html += '<div class="' + cls + '" data-index="' + i + '" data-line="' + item.line + '" data-uri="' + item.uri + '" style="padding-left:' + (4 + indent) + 'px;">';
			if (item.hasChildren) {
				// chevron-down(展开/可折叠) / chevron-right(已折叠)，与 VS Code 内置大纲一致
				var chevron = item.collapsed ? '\ueab6' : '\ueab4';
				html += '<span class="fold-icon" data-fold="' + i + '">' + chevron + '</span>';
			} else {
				html += '<span class="fold-icon fold-icon-placeholder"></span>';
			}
			html += '<span class="codicon ' + symClass + '">' + codiconChar + '</span>';
			html += '<span class="name">' + escapeHtml(item.name) + '</span>';
			if (item.isDeclaration) {
				html += '<span class="decl-badge">声明</span>';
			}
			if (shortcutMode && shortcutMap[i] !== undefined) {
				html += '<span class="shortcut-label">' + shortcutMap[i] + '</span>';
			}
			html += '</div>';
		}
		outlineList.innerHTML = html;
		var items = outlineList.querySelectorAll('.outline-item');
		for (var k = 0; k < items.length; k++) {
			(function(el) {
				el.addEventListener('click', function() {
					previewIndex = parseInt(this.getAttribute('data-index'));
					skipNextCursorLine = true;
					confirmSelection();
				});
			})(items[k]);
		}
		// 折叠/展开箭头点击
		var folds = outlineList.querySelectorAll('.fold-icon[data-fold]');
		for (var f = 0; f < folds.length; f++) {
			(function(el) {
				el.addEventListener('click', function(ev) {
					ev.stopPropagation();
					ev.preventDefault();
					var idx = parseInt(this.getAttribute('data-fold'));
					var flat = flatItems;
					if (idx < 0 || idx >= flat.length || !flat[idx].path) return;
					var path = flat[idx].path;
					if (collapsedPaths[path]) { delete collapsedPaths[path]; }
					else { collapsedPaths[path] = true; }
					filterItems(searchInput.value);
					render();
				});
			})(folds[f]);
		}
		// 恢复滚动位置
		outlineList.scrollTop = oldScrollTop;
		updateCollapseAllBtn();
	}

	function escapeHtml(text) {
		var div = document.createElement('div');
		div.textContent = text;
		return div.innerHTML;
	}

	function scrollToCenter(el) {
		if (!el) return;
		var ch = outlineList.clientHeight;
		var ih = el.offsetHeight;
		outlineList.scrollTop = el.offsetTop - (ch / 2) + (ih / 2);
	}

	function confirmSelection() {
		var flat = flatItems;
		if (previewIndex < 0 || previewIndex >= flat.length) return;
		selectedIndex = previewIndex;
		var item = flat[previewIndex];
		// 同步更新 lastCursorLine，防止后续 update 消息用旧位置重置大纲选中项
		lastCursorLine = item.line;
		vscode.postMessage({
			type: 'select', line: item.line, uri: item.uri,
			nameLine: item.nameLine, nameStartChar: item.nameStartChar, nameEndChar: item.nameEndChar
		});
		render();
	}

	function movePreview(index) {
		var flat = flatItems;
		if (flat.length === 0) return;
		var oldIndex = previewIndex;
		var newIndex = Math.max(0, Math.min(index, flat.length - 1));
		if (oldIndex === newIndex) return;
		// 只更新两个项的 CSS 类，不重建整个列表
		var oldEl = oldIndex >= 0 ? outlineList.querySelector('[data-index="' + oldIndex + '"]') : null;
		if (oldEl) {
			oldEl.classList.remove('preview');
			if (oldIndex === selectedIndex) {
				if (!isOutlineFocused()) { oldEl.classList.add('unfocused'); }
			}
		}
		previewIndex = newIndex;
		var newEl = outlineList.querySelector('[data-index="' + newIndex + '"]');
		if (newEl) {
			newEl.classList.add('preview');
			newEl.classList.remove('unfocused');
			scrollToCenter(newEl);
		}
	}

	function enterShortcutMode() {
		var flat = flatItems;
		if (flat.length === 0) return;
		shortcutMap = {};
		var count = Math.min(flat.length, SHORTCUT_KEYS.length);
		for (var i = 0; i < count; i++) { shortcutMap[i] = SHORTCUT_KEYS[i]; }
		shortcutMode = true;
		searchInput.readOnly = true;
		render();
		outlineList.focus();
	}

	function exitShortcutMode() {
		if (!shortcutMode) return;
		shortcutMode = false;
		shortcutMap = {};
		searchInput.readOnly = false;
		render();
	}

	function selectByLine(line) {
		var flat = flatItems;
		if (flat.length === 0) return;
		var best = 0;
		for (var i = 0; i < flat.length; i++) {
			if (flat[i].line <= line) { best = i; } else { break; }
		}
		// 如果已经有选中项，先清除它的 preview/selected 状态
		if (selectedIndex >= 0) {
			var oldEl = outlineList.querySelector('[data-index="' + selectedIndex + '"]');
			if (oldEl) {
				oldEl.classList.remove('selected', 'preview', 'unfocused');
			}
		}
		if (previewIndex >= 0 && previewIndex !== selectedIndex) {
			var prevEl = outlineList.querySelector('[data-index="' + previewIndex + '"]');
			if (prevEl) { prevEl.classList.remove('preview'); }
		}
		previewIndex = best;
		selectedIndex = best;
		// 给新选中项添加类
		var newEl = outlineList.querySelector('[data-index="' + best + '"]');
		if (newEl) {
			newEl.classList.add('selected');
			if (!isOutlineFocused()) { newEl.classList.add('unfocused'); }
			newEl.classList.add('preview');
			scrollToCenter(newEl);
		}
	}

	function filterItems(query) {
		// 支持空格分隔的多词搜索：每个词都必须匹配（AND），如 "app turn on"
		// 词可匹配符号的完整层级路径（父链 + 自身名），如 "App" 下的 "TurnOn" 可被 "app turn on" 命中
		var trimmed = (query || '').trim();
		if (!trimmed) { filteredItems = allItems; flatItems = flattenItems(filteredItems, 0, '', false); return; }
		var tokens = trimmed.split(/\s+/);
		var q = tokens.map(function(t) { return caseSensitive ? t : t.toLowerCase(); });
		function matchName(name) {
			var n = caseSensitive ? name : name.toLowerCase();
			for (var ti = 0; ti < q.length; ti++) {
				if (fuzzyMatch) {
					var qi = 0;
					for (var ni = 0; ni < n.length && qi < q[ti].length; ni++) {
						if (n[ni] === q[ti][qi]) qi++;
					}
					if (qi !== q[ti].length) return false;
				} else {
					if (n.indexOf(q[ti]) === -1) return false;
				}
			}
			return true;
		}
		function filterRecursive(items, pathText) {
			var result = [];
			for (var i = 0; i < items.length; i++) {
				var item = items[i];
				var curPath = (pathText ? pathText + ' ' : '') + item.name;
				var pathMatch = matchName(curPath);
				var childMatch = filterRecursive(item.children || [], curPath);
				if (pathMatch || childMatch.length > 0) {
					var copy = Object.assign({}, item);
					copy.children = pathMatch ? (item.children || []) : childMatch;
					result.push(copy);
				}
			}
			return result;
		}
		filteredItems = filterRecursive(allItems, '');
		flatItems = flattenItems(filteredItems, 0, '', true);
	}

	searchInput.addEventListener('input', function() {
		exitShortcutMode();
		filterItems(this.value);
		if (this.value) {
			previewIndex = 0;
			selectedIndex = -1;
		} else {
			previewIndex = -1;
			selectedIndex = -1;
			render();
			vscode.postMessage({ type: 'getCursorLine' });
			return;
		}
		render();
		// 滚动到第一项
		scrollToCenter(outlineList.querySelector('[data-index="0"]'));
	});

	searchInput.addEventListener('blur', function(e) {
		// 焦点移到 webview 内其他元素时不清除
		var related = e.relatedTarget;
		if (related && (outlineList.contains(related) || toggleCase.contains(related) || toggleFuzzy.contains(related) || related === searchInput)) {
			return;
		}
		// 点击 webview 内空白区域仅失去焦点，不清空搜索；
		// 焦点真正移出 webview（切到编辑器等其他界面）时由 window blur 统一清空
	});

	searchInput.addEventListener('keydown', function(e) {
		if (e.key === 'Escape') {
			if (shortcutMode) exitShortcutMode();
			else if (searchInput.value) { searchInput.value = ''; filterItems('');
                                        render();
                                        selectByLine(lastCursorLine);
                                        outlineList.focus(); render(); }
			return;
		}
		if (e.key === 'ArrowDown') {
			e.preventDefault(); exitShortcutMode();
			outlineList.focus(); movePreview(previewIndex < 0 ? 0 : previewIndex + 1);
			return;
		}
		if (e.key === 'Enter') {
			e.preventDefault();
			if (shortcutMode) exitShortcutMode();
			else {
				var flat = flatItems;
				if (flat.length === 1) { confirmSelection(); }
				else if (flat.length > 1) { enterShortcutMode(); }
			}
			return;
		}
	});

	outlineList.addEventListener('mousedown', function() { mouseDownOnList = true; });
	outlineList.addEventListener('focus', function() {
		if (mouseDownOnList) {
			mouseDownOnList = false;
			var selected = outlineList.querySelector('.outline-item.selected');
			if (selected) { selected.classList.remove('unfocused'); }
			return;
		}
		render();
		if (!shortcutMode) vscode.postMessage({ type: 'getCursorLine' });
	});
	outlineList.addEventListener('blur', function(e) {
                render(); exitShortcutMode();
                // 点击 webview 内空白区域仅失去焦点，不清空搜索；
                // 焦点真正移出 webview（切到编辑器等其他界面）时由 window blur 统一清空
        });

	// 整个 webview 失焦（切到编辑器等其他界面）时清空搜索并恢复光标跟随
	window.addEventListener('blur', function() {
		if (searchInput.value) {
			searchInput.value = '';
			filterItems('');
			previewIndex = -1;
			selectedIndex = -1;
			render();
			selectByLine(lastCursorLine);
		}
	});

document.addEventListener('keydown', function(e) {
		if (shortcutMode && e.target !== searchInput) {
			var key = e.key.toLowerCase();
			if (SHORTCUT_KEYS.indexOf(key) !== -1) {
				e.preventDefault();
				var idx = SHORTCUT_KEYS.indexOf(key);
				if (shortcutMap[idx] !== undefined) {
					previewIndex = idx; exitShortcutMode(); confirmSelection();
					// 快捷键选中跳转后清除搜索
					searchInput.value = ''; filterItems('');
                                        render();
                                        selectByLine(lastCursorLine);
                                        outlineList.focus();
				}
				return;
			}
			if (e.key.length === 1) exitShortcutMode();
		}
		if (e.target === outlineList || outlineList.contains(e.target)) {
			var flat = flatItems;
			if (flat.length === 0) return;
			if (e.key === 'ArrowDown') {
				e.preventDefault(); exitShortcutMode(); lockNav(); movePreview(previewIndex + 1);
			} else if (e.key === 'ArrowUp') {
				e.preventDefault(); exitShortcutMode(); lockNav();
				if (previewIndex <= 0) { movePreview(0); }
				else movePreview(previewIndex - 1);
			} else if (e.key === 'Enter') {
				e.preventDefault(); exitShortcutMode(); confirmSelection();
			} else if (e.key === '/') {
				e.preventDefault(); searchInput.focus(); searchInput.select();
			}
		}
	});

	document.addEventListener('mousedown', function(e) {
		if (!outlineList.contains(e.target) && e.target !== searchInput) exitShortcutMode();
	});

	window.addEventListener('message', function(event) {
		var message = event.data;
		switch (message.type) {
			case 'update':
				allItems = message.items || [];
				filterItems(searchInput.value);
				if (allItems.length > 0 && lastCursorLine >= 0) {
					// 设置选中变量，render() 会使用它们
					var flat = flatItems;
					var best = 0;
					for (var bi = 0; bi < flat.length; bi++) {
						if (flat[bi].line <= lastCursorLine) { best = bi; } else { break; }
					}
					previewIndex = best; selectedIndex = best;
				} else if (allItems.length > 0) {
					vscode.postMessage({ type: 'getCursorLine' });
					previewIndex = -1; selectedIndex = -1;
				} else {
					previewIndex = -1; selectedIndex = -1;
				}
				render();
				// 延迟滚动，确保在所有同步 render() 完成后执行
				requestAnimationFrame(function() {
					if (selectedIndex >= 0) {
						scrollToCenter(outlineList.querySelector('[data-index="' + selectedIndex + '"]'));
					}
				});
				break;
			case 'cursorLine':
                                if (skipNextCursorLine) { skipNextCursorLine = false; }
                                else if (!isOutlineFocused()) { lastCursorLine = message.line; selectByLine(message.line); }
                                else { lastCursorLine = message.line; }
                                break;
                        case 'cursorChanged':
				lastCursorLine = message.line;
				// 仅当焦点不在大纲列表时清除搜索（如用户点击编辑器）
				if (!isOutlineFocused() && searchInput.value) {
					searchInput.value = '';
					filterItems('');
					previewIndex = -1;
					selectedIndex = -1;
					render();
				}
				if (!navLockTimer && !shortcutMode) selectByLine(message.line);
				break;
			case 'editorClicked':
                                // 仅当焦点不在大纲列表时清除搜索
                                if (!isOutlineFocused()) {
                                        searchInput.value = ''; exitShortcutMode(); filterItems('');
                                        previewIndex = -1; render();
                                }
                                break;
                        case 'focusSearch':
				searchInput.focus();
				searchInput.select();
				break;
			case 'keybindingChanged':
				searchInput.placeholder = '搜索大纲（空格分隔多词）(' + message.keybinding + ')';
				break;
		}
	});

	vscode.postMessage({ type: 'getCursorLine' });
	vscode.postMessage({ type: 'refresh' });
})();
