// 渲染层用的视图模型入口：把 src/shared/ 的双模文件（Node 侧 require、页面侧全局）
// 收进一处 import。**utils 必须先加载**——works-view / agent-view 在模块加载时
// 就要拿到它。

import utils from "../shared/utils";
import worksView from "../shared/works-view";
import agentView from "../shared/agent-view";

export const { escapeHtml, formatTime, dateGroupLabel, getDomainColor } = utils;
export { worksView, agentView };
