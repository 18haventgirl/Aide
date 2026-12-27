# Aide 的界面设计

每天打开 Aide，先回答一个问题，「我今天可以推进哪件事？」界面围绕一条建议、一周日程和一处输入来组织。这里展示的图片都来自虚构账号。

![桌面首页](assets/assistant/today.png)

## 参考和选择

[Linear 的界面改版记录](https://linear.app/now/behind-the-latest-design-refresh)介绍了如何调整侧栏、图标和层次。[Microsoft To Do 的 My Day](https://www.microsoft.com/en-us/microsoft-365/microsoft-to-do-list-app)把每天的计划和建议放在同一入口。Aide 从中选取了清晰的导航层次和按天聚焦的方式。插画、中文文案和交互均为本项目设计。

- **今天**。把最需要处理的步骤放在问候语下方。已错过的时段可以直接预览重排。右侧七日历可换周、回到今天，从选中日期开始新计划。
- **对话**。空白会话使用居中的输入区。首条消息后收起插画，保持发送目标、记忆选项和停止按钮可见。模型标识取自服务配置。
- **记忆**。用户可核对来源、更正或停用，按需要把时间偏好带进计划。时段预填与向模型发送原文是两个独立操作。
- **行动计划**。进度、剩余时间、产出和最近的待办并列可见。已交付步骤可以回到当时保存的笔记。未开始的时段可以在[日历导出预览](assets/assistant/calendar-mobile.png)中核对。
- **搜索**。Ctrl / ⌘ + K 打开查找框。方向键切换候选，Enter 打开，Esc 关闭。检索当前账号已加载的页面、计划和记忆，不调用大模型。
- **我的记录**。打开[笔记](assets/assistant/records.png)搜索交付内容，也可在[手机待办](assets/assistant/tasks-mobile.png)中查看进度与截止时间。统计按需展开，为小屏幕保留更多行空间。

## 交互约束

桌面可折叠或拖动侧栏。窄屏改用底部导航，次级功能收进「更多」。卡片布局根据可用宽度切换，避免在缩放或双栏窗口中挤压。蓝色突出主操作，状态同时配文字。界面响应减少动画的系统设置。

浏览器测试使用临时数据库、无头 Chromium 和虚构模型。对话、日期切换、空状态、保存后的卡片、执行前预览都由实际操作生成。检查项包括 320 px 窄屏、键盘、读屏名称和 axe 可自动检查的项目。自动检查无法代替读屏软件与真人试用。

## 晨光插画

[应用内的 WebP](../ui/public/aide-dawn.webp) 由内置 imagegen 生成原画后转码。登录页、对话页和首页通过 CSS 使用不同的取景。离线演示将同一份图片内嵌到 HTML。插画不承载信息，图片不可用时不影响操作。

<details>
<summary>查看生成原画时使用的最终提示词</summary>

```text
Original commissioned digital landscape illustration for a premium personal productivity app. Standalone landscape artwork only, edge-to-edge, no UI. Ultra wide panoramic cinematic landscape aspect ratio, at least 2.8:1 if possible. A beautiful new morning above a still alpine lake, mist in the distance. Luminous soft periwinkle and powder blue sky with sparse high soft edges of clouds, peach-gold sun disk coming up behind successively more indigo mountain ridges, subtle warm glints on a quiet expansive lake in the valley. An elegant small single white folded paper airplane with crisp light-catching ivory folds floating toward the upper right, iconic and legible, located at 76 percent of the width from the left and 39 percent of the height, about one tenth of the frame wide, gentle sense of hope. Painterly and graphic at once, atmospheric depth, finest subtle paper grain, designed like a modern premium desktop wallpaper, tranquil Swiss travel poster meets a contemporary refined cinematic editorial illustration, crisp silhouettes and silhouettes of a few dark blue pines on the far right, nuanced graduated color, rich ultramarine, luminous mist-blue, sky blue, very pale warm apricot. Important asymmetric composition: sun and mountaintops at x=65% to 90%, middle band; keep ALL of the left 43 percent almost empty, very light powder-blue sky and distant mist fading to near-white softly so it can later receive dark text, only soft mist silhouettes in lower left. Upper right sky has beautiful clouds and the plane has breathing room. Make the central horizontal strip of the art work as a wide header crop; focal details confined to this middle strip. No people, no lettering, no words, no logo, no text, no watermark, no buildings, no roads, no dashed lines or aircraft trails, no frame. This is the background asset, not a design mockup. Very high quality.
```

</details>
