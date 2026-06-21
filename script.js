// =====================================================================
// 番茄钟（Pomodoro Timer）主逻辑脚本
// ---------------------------------------------------------------------
// 整体架构：
//   用户操作 ──►  修改 state  ──►  调用 render()  ──►  同步 UI
//   定时器  ──►  修改 state  ──►  调用 render()  ──►  同步 UI
//
// 设计要点：
//   1. 用一个集中的 state 对象保存所有运行时状态
//   2. render() 是唯一的渲染入口，所有状态变化后都调用一次
//   3. setInterval 每秒触发 tick()，负责倒计时
//   4. 每个阶段独立保存剩余时间（timeRemaining 是对象）
//      → 切换 tab 不会重置任何阶段的进度
//   5. 同一时间只能有一个阶段在跑；启动新阶段时，若有别的阶段在跑，
//      会重置那个正在跑的阶段（带 confirm 确认）
// =====================================================================


// ============================ 配置区 ============================
// PHASES：定义番茄钟的三个阶段
//   - WORK        专注工作（25 分钟）
//   - SHORT_BREAK 短休息（5 分钟）
//   - LONG_BREAK  长休息（15 分钟）
// 注意：duration 的单位是「秒」，调用 formatTime 时再换算成分:秒
const PHASES = {
    WORK:        { name: '专注工作', duration: 25 * 60 },
    SHORT_BREAK: { name: '短休息',   duration:  5 * 60 },
    LONG_BREAK:  { name: '长休息',   duration: 15 * 60 }
};

// 每完成 4 个番茄钟，触发一次长休息（替代通常的短休息）
const POMODOROS_BEFORE_LONG_BREAK = 4;

// SVG 圆环进度条的几何参数
// 半径 140，圆周长 ≈ 879.65，配合 stroke-dasharray 实现弧形进度效果
const RADIUS = 140;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;


// ============================ 状态区 ============================
// state：整个应用的"唯一数据源"
//
//   phase              当前显示/选中的阶段（用户点的是哪个 tab）
//                      ≠ runningPhase —— 用户可以看着 Short Break 而 Work 在后台跑
//   runningPhase       正在计时的阶段；null 表示没有任何计时器在跑
//   timeRemaining      各阶段剩余秒数（key = 阶段名）
//                      每个阶段独立保存，切 tab 不会重置任何阶段的进度
//   completedPomodoros 已完成的番茄钟总数（休息阶段结束不计入）
//   intervalId         setInterval 返回的 ID，用于暂停时清除定时器
const state = {
    phase: 'WORK',
    runningPhase: null,
    timeRemaining: {
        WORK:        PHASES.WORK.duration,
        SHORT_BREAK: PHASES.SHORT_BREAK.duration,
        LONG_BREAK:  PHASES.LONG_BREAK.duration
    },
    completedPomodoros: 0,
    intervalId: null
};


// ============================ DOM 元素缓存 ============================
// 把所有需要操作的 DOM 节点提前查好，存到 els 对象中
// 好处：避免每次 render 都重复查询 DOM，提高性能
const $ = id => document.getElementById(id);
const els = {
    status:        $('status'),            // 顶部状态文字
    timeDisplay:   $('time-display'),      // 圆环中央的 MM:SS 时间显示
    circle:        $('progress-circle'),   // SVG 圆环的"前景"圆
    startBtn:      $('start-btn'),         // 开始 / 暂停 按钮（共用）
    resetBtn:      $('reset-btn'),         // 重置按钮
    count:         $('pomodoro-count'),    // 已完成番茄数大数字
    dots:          $('counter-dots'),      // 4 颗进度小圆点的容器
    tabs:          document.querySelectorAll('.phase-tab'), // 顶部的 3 个阶段选项卡
    body:          document.body            // 用于切换 body class 来改变主题色
};


// ============================ 工具函数 ============================
// pad(n)：把数字补成两位字符串，例如 5 → "05"
const pad = n => String(n).padStart(2, '0');

// formatTime(s)：把秒数格式化成 "MM:SS"
//   例：formatTime(65) → "01:05"
const formatTime = s => `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;


// ============================ 渲染入口 ============================
// render()：把 state 当前值同步到页面上所有 UI 元素
// 这是整个应用唯一的渲染入口——所有状态变化后都调用一次
//
// 关键：所有显示都基于「当前选中的 tab（state.phase）」，不是 runningPhase
//       切到任意 tab 都能看到该 tab 自己的剩余时间和进度
function render() {
    const displayed = state.phase;
    const time = state.timeRemaining[displayed];

    // ---- 1. 文字部分 ----
    els.timeDisplay.textContent = formatTime(time);
    els.status.textContent      = PHASES[displayed].name;
    els.count.textContent       = state.completedPomodoros;
    // 按钮文字：当前 tab 正在跑 → "暂停"，否则 → "开始"
    els.startBtn.textContent    = (state.runningPhase === displayed) ? '暂停' : '开始';

    // ---- 2. 主题色：跟随当前选中的 tab ----
    els.body.classList.remove('work', 'short-break', 'long-break');
    els.body.classList.add(
        displayed === 'WORK'        ? 'work' :
        displayed === 'SHORT_BREAK' ? 'short-break' : 'long-break'
    );

    // ---- 3. 圆环进度条：跟随当前 tab 的剩余时间 ----
    const total = PHASES[displayed].duration;
    const progress = 1 - time / total;
    els.circle.style.strokeDashoffset = CIRCUMFERENCE * progress;

    // ---- 4. 4 颗进度小圆点 ----
    const done = state.completedPomodoros % POMODOROS_BEFORE_LONG_BREAK;
    els.dots.innerHTML = '';
    for (let i = 0; i < POMODOROS_BEFORE_LONG_BREAK; i++) {
        const dot = document.createElement('div');
        dot.className = 'dot' + (i < done ? ' completed' : '');
        els.dots.appendChild(dot);
    }

    // ---- 5. 选项卡状态 ----
    //   .active   = 当前选中的 tab（白色背景 + 主题色文字）
    //   .running  = 正在计时的 tab（右上角脉动小绿点，可能不在用户当前看的那个上）
    els.tabs.forEach(tab => {
        const phase = tab.dataset.phase;
        tab.classList.toggle('active',  phase === displayed);
        tab.classList.toggle('running', phase === state.runningPhase);
    });
}


// ============================ 用户控制 ============================
// toggle()：开始 ↔ 暂停 切换（共用一个按钮）
// 三种情况：
//   1. 当前 tab 正在跑                → 暂停
//   2. 有别的 tab 在跑                → 弹 confirm → 重置旧 tab → 启动当前 tab
//   3. 没有任何 tab 在跑              → 启动当前 tab
function toggle() {
    if (state.runningPhase === state.phase) {
        // 情况 1：当前 tab 正在跑 → 暂停
        clearInterval(state.intervalId);
        state.intervalId = null;
        state.runningPhase = null;
    } else if (state.runningPhase !== null) {
        // 情况 2：有别的 tab 在跑 → 弹确认
        const fromName = PHASES[state.runningPhase].name;
        const toName   = PHASES[state.phase].name;
        const ok = confirm(
            `「${fromName}」正在计时。\n` +
            `开始「${toName}」将重置「${fromName}」的进度。\n\n` +
            `确定要继续吗？`
        );
        if (!ok) return;
        // 用户同意 → 重置那个正在跑的 tab 的进度
        state.timeRemaining[state.runningPhase] = PHASES[state.runningPhase].duration;
        // 启动当前 tab（从它当前的 timeRemaining 开始，可能是满的，也可能是之前暂停的）
        startInterval();
    } else {
        // 情况 3：没有任何 tab 在跑 → 直接启动当前 tab
        startInterval();
    }
    render();
}

// startInterval()：把 state.phase 设为 runningPhase，并启动 1 秒一次的 tick
// 调用前应确保 state.phase 已是想要启动的那个阶段
// 内部会清掉旧 interval 再开新的（防止多次点击产生多个 timer）
function startInterval() {
    if (state.intervalId) clearInterval(state.intervalId);
    state.runningPhase = state.phase;
    state.intervalId = setInterval(tick, 1000);
}

// reset()：重置当前选中的 tab
//   - 如果当前 tab 正在跑，顺手把它的计时器也停了
//   - 不会影响其他 tab（包括正在后台跑的）
function reset() {
    if (state.runningPhase === state.phase) {
        clearInterval(state.intervalId);
        state.intervalId = null;
        state.runningPhase = null;
    }
    state.timeRemaining[state.phase] = PHASES[state.phase].duration;
    render();
}

// setPhase(phase)：用户点击顶部选项卡时切换"显示中的 tab"
//   - 非法阶段名 → 忽略
//   - 与当前 tab 相同 → 忽略
//   - 否则：仅修改 state.phase，**不动任何计时器/进度**
//     切换 tab 不会重置任何阶段
//     如果某个 tab 在后台跑，切走它仍然继续跑；切回来时显示原进度
function setPhase(phase) {
    if (!PHASES[phase] || phase === state.phase) return;
    state.phase = phase;
    render();
}


// ============================ 倒计时核心 ============================
// tick()：被 setInterval 每秒调用一次
//   - 找到 runningPhase，把它的剩余时间 -1
//   - 减到 < 0 触发：番茄数 +1（仅工作阶段）→ 发通知 → 自动切下一阶段
function tick() {
    const running = state.runningPhase;
    state.timeRemaining[running]--;
    if (state.timeRemaining[running] < 0) {
        const wasWork = running === 'WORK';
        if (wasWork) state.completedPomodoros++;
        notify(wasWork);
        advancePhase();
        return;
    }
    render();
}

// advancePhase()：自动切到下一阶段
//   - 工作 → 休息：番茄数是 4 的倍数走长休息，否则短休息
//   - 休息 → 工作
//
// 注意：interval 保持不变（不清旧的、不开新的），只换 state.runningPhase
//       同时把 state.phase 也同步过去，让用户看到新阶段的界面
function advancePhase() {
    const finished = state.runningPhase;
    let next;
    if (finished === 'WORK') {
        next = state.completedPomodoros % POMODOROS_BEFORE_LONG_BREAK === 0
            ? 'LONG_BREAK' : 'SHORT_BREAK';
    } else {
        next = 'WORK';
    }
    state.runningPhase = next;
    state.phase        = next;             // 视图也同步过去
    state.timeRemaining[next] = PHASES[next].duration;
    render();
}


// ============================ 桌面通知 ============================
// notify(wasWork)：根据刚结束的阶段发出对应文案的桌面通知
function notify(wasWork) {
    // ---- 1. 准备通知的标题和正文 ----
    let title, body;
    if (wasWork) {
        const long = state.completedPomodoros % POMODOROS_BEFORE_LONG_BREAK === 0;
        title = long ? '🎉 该长休息了！' : '☕ 该休息一下了！';
        body  = long
            ? `已完成 ${state.completedPomodoros} 个番茄钟，奖励自己 15 分钟长休息吧`
            : `已完成 ${state.completedPomodoros} 个番茄钟，休息 5 分钟`;
    } else {
        title = '🍅 休息结束！';
        body  = '准备开始下一个番茄钟';
    }

    // ---- 2. 浏览器不支持 Notification API 则直接返回 ----
    if (!('Notification' in window)) return;

    // 实际触发通知的内部函数
    // 加 try/catch 是为了兼容某些浏览器在非安全上下文（file://、http://）下会抛错
    const fire = () => {
        try { new Notification(title, { body, silent: false }); } catch (_) {}
    };

    // ---- 3. 根据通知权限状态分支处理 ----
    if (Notification.permission === 'granted') {
        fire();
    } else if (Notification.permission !== 'denied') {
        // 还没决定 → 申请权限，授权后再发
        Notification.requestPermission().then(p => p === 'granted' && fire());
    }
}


// ============================ 事件绑定 ============================
els.startBtn.addEventListener('click', toggle);
els.resetBtn.addEventListener('click', reset);
els.tabs.forEach(tab => {
    tab.addEventListener('click', () => setPhase(tab.dataset.phase));
});


// ============================ 初始化 ============================
// 页面加载时主动请求一次通知权限
if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
}

// 首次渲染：把初始 state 反映到 UI 上
render();
