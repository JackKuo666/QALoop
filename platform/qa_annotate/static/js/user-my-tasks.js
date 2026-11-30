/**
 * 我的任务管理模块 JavaScript
 * 提供已领取任务的查看和跳转标注功能
 */

(function() {
    'use strict';

    // 引用全局的翻译函数
    // 翻译函数由 i18n-helper.js 提供

    // 模块私有状态
    let listPaginator = null;
    let container = null;

    // 我的任务管理模块
    const UserMyTasks = {
        init: function(containerElement) {
            container = containerElement;
            this.initPaginators();
            this.initEventListeners();
            this.loadMyTasks();
        },

        initPaginators: function() {
            // 初始化我的任务列表分页器
            listPaginator = createPaginator('myTasks', {
                initialPage: 1,
                initialPageSize: 20,
                onPageChange: (page, pageSize) => {
                    this.loadMyTasks();
                },
                onPageSizeChange: (pageSize) => {
                    this.loadMyTasks();
                }
            });
        },

        initEventListeners: function() {
            // 刷新列表
            const refreshBtn = container.querySelector('#refreshMyTasksBtn');
            if (refreshBtn) {
                refreshBtn.addEventListener('click', () => {
                    this.loadMyTasks();
                });
            }
            // 使用说明按钮
            const showUsageBtn = container.querySelector('#showMyTasksUsageBtn');
            if (showUsageBtn) {
                showUsageBtn.addEventListener('click', () => {
                    this.showMyTasksUsage();
                });
            }
        },

        loadMyTasks: async function() {
            if (!listPaginator) return;

            const tbody = container.querySelector('#myTasksTableBody');
            if (!tbody) return;

            try {
                tbody.innerHTML = `<tr><td colspan="10" class="loading">${t('common.loading')}</td></tr>`;

                const skip = listPaginator.getSkip();
                const limit = listPaginator.getLimit();

                const tasks = await apiGet(`/datasets/tasks/my?skip=${skip}&limit=${limit}`);

                const emptyState = container.querySelector('#myTasksEmptyState');
                const paginationContainer = container.querySelector('#myTasksPaginationContainer');

                if (tasks.length === 0) {
                    tbody.innerHTML = '';
                    if (emptyState) emptyState.classList.remove('hidden');
                    if (paginationContainer) paginationContainer.classList.add('hidden');
                    return;
                }

                if (emptyState) emptyState.classList.add('hidden');
                if (paginationContainer) paginationContainer.classList.remove('hidden');

                tbody.innerHTML = tasks.map(task => {
                    const category = task.category
                        ? `<span class="category-requirement has-category">${escapeHtml(task.category)}</span>`
                        : '-';

                    const evaluationDimensions = task.evaluation_dimensions && task.evaluation_dimensions.length > 0
                        ? `<div class="evaluation-dimension-tags">${task.evaluation_dimensions.map(dim =>
                            `<span class="evaluation-dimension-tag" title="${escapeHtml(dim.description || '')}">${escapeHtml(dim.name)}</span>`
                        ).join('')}</div>`
                        : '-';

                    const deadlineInfo = this.formatDeadline(task.deadline);

                    const taskDescription = task.task_description
                        ? `<div class="task-description" title="${escapeHtml(task.task_description)}">${escapeHtml(task.task_description)}</div>`
                        : '-';

                    const evaluationPurpose = task.evaluation_purpose
                        ? `<div class="evaluation-purpose" title="${escapeHtml(task.evaluation_purpose)}">${escapeHtml(task.evaluation_purpose)}</div>`
                        : '-';

                    // 渲染进度
                    const progressHtml = this.renderProgress(task);

                    return `
                        <tr>
                            <td>${escapeHtml(task.dataset_name)}</td>
                            <td>${taskDescription}</td>
                            <td>${category}</td>
                            <td>${task.target_annotation_count}${t('task.qaUnit')}</td>
                            <td>${progressHtml}</td>
                            <td>${escapeHtml(task.project_name || '-')}</td>
                            <td>${evaluationPurpose}</td>
                            <td>${deadlineInfo}</td>
                            <td>${evaluationDimensions}</td>
                            <td>
                                <div class="action-buttons">
                                    <button class="btn btn-sm btn-primary" onclick="window.UserMyTasks.startAnnotation(${task.dataset_id})">${t('common.startAnnotate')}</button>
                                    <button class="btn btn-sm btn-secondary" onclick="window.UserMyTasks.releaseTask(${task.dataset_id})">${t('task.release')}</button>
                                </div>
                            </td>
                        </tr>
                    `;
                }).join('');

                // 更新分页信息
                const hasMore = tasks.length === limit;
                listPaginator.setTotalCount((listPaginator.currentPage - 1) * limit + tasks.length + (hasMore ? 1 : 0));
                listPaginator.render();

            } catch (error) {
                console.error('加载我的任务列表失败:', error);
                tbody.innerHTML = `<tr><td colspan="10" class="loading">${t('common.loadFailedRetry')}</td></tr>`;
                showError(t('task.loadMyTasksFailed') + ': ' + (error.message || t('common.unknownError')));
            }
        },

        startAnnotation: function(datasetId) {
            // 跳转到标注工作台
            window.location.href = `/annotation?dataset_id=${datasetId}`;
        },

        releaseTask: async function(datasetId) {
            // 确认退回任务
            if (!confirm(t('task.releaseConfirm'))) {
                return;
            }

            try {
                // 调用退回任务API
                await apiPost(`/datasets/tasks/${datasetId}/release`, {});

                // 显示成功消息
                showSuccess(t('task.taskReleased'));

                // 刷新任务列表
                this.loadMyTasks();
            } catch (error) {
                console.error(t('task.releaseFailed') + ':', error);
                showError(t('task.releaseFailed') + ': ' + (error.message || t('common.unknownError')));
            }
        },

        formatDeadline: function(deadlineString) {
            if (!deadlineString) return '-';

            try {
                const deadline = new Date(deadlineString);
                const now = new Date();
                const diff = deadline - now;

                const formattedDate = this.formatDateTime(deadlineString);

                if (diff < 0) {
                    // 已过期
                    return `<span class="deadline-countdown expired">${formattedDate} (${t('task.expired')})</span>`;
                } else if (diff < 24 * 60 * 60 * 1000) {
                    // 少于24小时
                    const hours = Math.floor(diff / (60 * 60 * 1000));
                    const minutes = Math.floor((diff % (60 * 60 * 1000)) / (60 * 1000));
                    const timeLeft = t('task.expiresInMinutes', { hours: hours, minutes: minutes });
                    return `<span class="deadline-countdown danger">${formattedDate}<br><small>${timeLeft}</small></span>`;
                } else if (diff < 3 * 24 * 60 * 60 * 1000) {
                    // 少于3天
                    const days = Math.floor(diff / (24 * 60 * 60 * 1000));
                    const hours = Math.floor((diff % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
                    const timeLeft = t('task.expiresInHours', { days: days, hours: hours });
                    return `<span class="deadline-countdown warning">${formattedDate}<br><small>${timeLeft}</small></span>`;
                } else {
                    // 还有充足时间
                    return formattedDate;
                }
            } catch (e) {
                return deadlineString;
            }
        },

        formatDateTime: function(dateTimeString) {
            if (!dateTimeString) return '-';
            try {
                const date = new Date(dateTimeString);
                const year = date.getFullYear();
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const day = String(date.getDate()).padStart(2, '0');
                const hours = String(date.getHours()).padStart(2, '0');
                const minutes = String(date.getMinutes()).padStart(2, '0');
                return `${year}-${month}-${day} ${hours}:${minutes}`;
            } catch (e) {
                return dateTimeString;
            }
        },

        renderProgress: function(task) {
            if (task.annotated_count === undefined || task.annotated_count === null) {
                return '-';
            }

            const total = task.target_annotation_count || 0;
            const annotated = task.annotated_count || 0;
            const rate = task.progress_rate || 0;

            if (total === 0) {
                return '-';
            }

            const percentage = Math.round(rate);
            const progressBarClass = percentage === 100 ? 'progress-bar-complete' :
                                    percentage >= 80 ? 'progress-bar-high' :
                                    percentage >= 50 ? 'progress-bar-medium' :
                                    'progress-bar-low';

            return `
                <div class="task-progress">
                    <div class="task-progress-text">
                        ${annotated} / ${total} (${percentage}%)
                    </div>
                    <div class="task-progress-bar-container">
                        <div class="task-progress-bar ${progressBarClass}" style="width: ${percentage}%"></div>
                    </div>
                </div>
            `;
        },

        showMyTasksUsage: function() {
            const usageContent = `
                <div style="max-width: 800px; line-height: 1.6;">
                    <div style="margin-bottom: 20px;">
                        <h3 style="color: #333; border-bottom: 2px solid #2196F3; padding-bottom: 8px;">
                            ${t('task.usageGuideTitle')}
                        </h3>
                        <div style="background: #f5f5f5; padding: 15px; border-radius: 5px; margin-top: 10px;">
                            <h4 style="margin-top: 0; color: #2196F3;">${t('myTasksUsage.s1Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('myTasksUsage.s1i1')}</li>
                                <li>${t('myTasksUsage.s1i2')}</li>
                                <li>${t('myTasksUsage.s1i3')}</li>
                                <li>${t('myTasksUsage.s1i4')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('myTasksUsage.s2Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('myTasksUsage.s2i1')}</li>
                                <li>${t('myTasksUsage.s2i2')}</li>
                                <li>${t('myTasksUsage.s2i3')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('myTasksUsage.s3Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('myTasksUsage.s3i1')}</li>
                                <li>${t('myTasksUsage.s3i2')}</li>
                                <li>${t('myTasksUsage.s3i3')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('myTasksUsage.s4Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('myTasksUsage.s4i1')}</li>
                                <li>${t('myTasksUsage.s4i2')}</li>
                                <li>${t('myTasksUsage.s4i3')}</li>
                                <li>${t('myTasksUsage.s4i4')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('myTasksUsage.s5Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('myTasksUsage.s5i1')}</li>
                                <li>${t('myTasksUsage.s5i2')}</li>
                                <li>${t('myTasksUsage.s5i3')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('myTasksUsage.s6Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('myTasksUsage.s6i1')}</li>
                                <li>${t('myTasksUsage.s6i2')}</li>
                            </ul>
                        </div>
                    </div>

                    <div style="margin-bottom: 20px;">
                        <h3 style="color: #333; border-bottom: 2px solid #FF9800; padding-bottom: 8px;">
                            ${t('myTasksUsage.tipsTitle')}
                        </h3>
                        <div style="background: #fff3cd; padding: 15px; border-radius: 5px; border-left: 4px solid #FF9800; margin-top: 10px;">
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li><strong>${t('myTasksUsage.tip1Label')}</strong> ${t('myTasksUsage.tip1Text')}</li>
                                <li><strong>${t('myTasksUsage.tip2Label')}</strong> ${t('myTasksUsage.tip2Text')}</li>
                                <li><strong>${t('myTasksUsage.tip3Label')}</strong> ${t('myTasksUsage.tip3Text')}</li>
                                <li><strong>${t('myTasksUsage.tip4Label')}</strong> ${t('myTasksUsage.tip4Text')}</li>
                                <li><strong>${t('myTasksUsage.tip5Label')}</strong> ${t('myTasksUsage.tip5Text')}</li>
                            </ul>
                        </div>
                    </div>
                </div>
            `;

            // 显示对话框（隐藏提交按钮，只显示关闭按钮）
            openModal(t('task.usageGuideTitle'), usageContent, null, true);
        }
    };

    // 导出到全局
    window.UserMyTasks = UserMyTasks;
})();
