/**
 * 用户种子问题管理模块 JavaScript
 * 提供用户自己的种子问题的查看、编辑、删除功能
 */

(function() {
    'use strict';

    // 引用全局的翻译函数
    // 翻译函数由 i18n-helper.js 提供

    // 模块私有状态
    let listPaginator = null;
    let editingQuestionId = null;
    let container = null;
    let questionTypes = {}; // 类型/亚类选项 {type: [subtypes]}

    // 用户种子问题管理模块
    const UserSeedQuestion = {
        init: function(containerElement) {
            container = containerElement;
            this.initPaginators();
            this.initEventListeners();
            this.loadQuestionTypes();
            this.loadMyQuestions();
        },

        initPaginators: function() {
            // 初始化我的问题列表分页器
            listPaginator = createPaginator('list', {
                initialPage: 1,
                initialPageSize: 20,
                onPageChange: (page, pageSize) => {
                    this.loadMyQuestions();
                },
                onPageSizeChange: (pageSize) => {
                    this.loadMyQuestions();
                }
            });
        },

        initEventListeners: function() {
            // 搜索
            const searchInput = container.querySelector('#searchInput');
            if (searchInput) {
                let searchTimeout;
                searchInput.addEventListener('input', (e) => {
                    clearTimeout(searchTimeout);
                    searchTimeout = setTimeout(() => {
                        this.loadMyQuestions();
                    }, 500);
                });
            }

            // 刷新列表
            const refreshListBtn = container.querySelector('#refreshListBtn');
            if (refreshListBtn) {
                refreshListBtn.addEventListener('click', () => {
                    this.loadMyQuestions();
                });
            }

            // 使用说明按钮
            const showUsageBtn = container.querySelector('#showSeedQuestionUsageBtn');
            if (showUsageBtn) {
                showUsageBtn.addEventListener('click', () => {
                    this.showSeedQuestionUsage();
                });
            }

            // 添加问题按钮
            const addQuestionBtn = container.querySelector('#addQuestionBtn');
            if (addQuestionBtn) {
                addQuestionBtn.addEventListener('click', () => {
                    this.showAddModal();
                });
            }

            // 导入CSV按钮
            const importCsvBtn = container.querySelector('#importCsvBtn');
            if (importCsvBtn) {
                importCsvBtn.addEventListener('click', () => {
                    this.showImportCsvModal();
                });
            }

            // 编辑模态框
            this.initEditModal();
            // 添加模态框
            this.initAddModal();
            // 导入CSV模态框
            this.initImportCsvModal();
        },

        loadQuestionTypes: async function() {
            try {
                const types = await apiGet('/seed-questions/options/types');
                questionTypes = types;
                this.populateTypeSelects();
            } catch (error) {
                console.error('加载类型选项失败:', error);
                showError(t('error.loadTypeOptionsFailedRetry'));
            }
        },

        populateTypeSelects: function() {
            const typeSelects = ['editType', 'addType'];

            typeSelects.forEach(selectId => {
                const select = container.querySelector('#' + selectId);
                if (!select) return;

                // 清空现有选项（保留第一个提示选项）
                select.innerHTML = `<option value="">${t('seedQuestion.selectTypePlaceholder')}</option>`;

                // 添加类型选项
                Object.keys(questionTypes).sort().forEach(type => {
                    const option = document.createElement('option');
                    option.value = type;
                    option.textContent = type;
                    select.appendChild(option);
                });
            });
        },

        updateSubtypes: function(event) {
            const typeSelect = event ? event.target : null;
            if (!typeSelect) return;

            const isAdd = typeSelect.id === 'addType';
            const subtypeSelectId = isAdd ? 'addSubtype' : 'editSubtype';
            const subtypeSelect = container.querySelector('#' + subtypeSelectId);

            if (!subtypeSelect) return;

            // 清空现有选项
            subtypeSelect.innerHTML = '';

            const selectedType = typeSelect.value;
            if (!selectedType || !questionTypes[selectedType]) {
                const option = document.createElement('option');
                option.value = '';
                option.textContent = t('error.selectTypeFirst');
                subtypeSelect.appendChild(option);
                return;
            }

            // 添加亚类选项
            const defaultOption = document.createElement('option');
            defaultOption.value = '';
            defaultOption.textContent = t('error.selectSubtype');
            subtypeSelect.appendChild(defaultOption);

            questionTypes[selectedType].sort().forEach(subtype => {
                const option = document.createElement('option');
                option.value = subtype;
                option.textContent = subtype;
                subtypeSelect.appendChild(option);
            });
        },

        loadMyQuestions: async function() {
            if (!listPaginator) return;

            const tbody = container.querySelector('#questionsTableBody');
            if (!tbody) return;

            try {
                tbody.innerHTML = `<tr><td colspan="10" class="loading">${t('common.loading')}</td></tr>`;

                const skip = listPaginator.getSkip();
                const limit = listPaginator.getLimit();

                const search = container.querySelector('#searchInput')?.value.trim() || null;

                const params = new URLSearchParams({
                    skip: skip.toString(),
                    limit: limit.toString()
                });
                if (search) {
                    params.append('search', search);
                }

                const questions = await apiGet(`/seed-questions/?${params.toString()}`);

                if (questions.length === 0) {
                    tbody.innerHTML = `<tr><td colspan="10" class="empty-state"><div class="empty-state-icon">📝</div><div class="empty-state-text">${t('common.noData')}</div></td></tr>`;
                    const paginationContainer = container.querySelector('#listPaginationContainer');
                    if (paginationContainer) paginationContainer.classList.add('hidden');
                    return;
                }

                tbody.innerHTML = questions.map(q => `
                    <tr>
                        <td>${q.id}</td>
                        <td>${escapeHtml(q.question)}</td>
                        <td>${escapeHtml(q.type)}</td>
                        <td>${escapeHtml(q.subtype)}</td>
                        <td>${escapeHtml(q.species_or_domain || '-')}</td>
                        <td>${escapeHtml(q.model || '-')}</td>
                        <td>${q.date ? this.formatDate(q.date) : '-'}</td>
                        <td>${q.is_verified ? '✓' : '-'}</td>
                        <td>${this.formatDateTime(q.created_at)}</td>
                        <td>
                            <div class="action-buttons">
                                <button class="btn btn-sm btn-primary" onclick="window.UserSeedQuestion.editQuestion(${q.id})">${t('actions.edit')}</button>
                                <button class="btn btn-sm btn-danger" onclick="window.UserSeedQuestion.deleteQuestion(${q.id})">${t('actions.delete')}</button>
                            </div>
                        </td>
                    </tr>
                `).join('');

                // 更新分页信息（需要获取总数）
                const total = await this.getMyQuestionsCount(search);
                listPaginator.setTotalCount(total);
                listPaginator.render();
                const paginationContainer = container.querySelector('#listPaginationContainer');
                if (paginationContainer) paginationContainer.classList.remove('hidden');

            } catch (error) {
                console.error('加载问题列表失败:', error);
                tbody.innerHTML = `<tr><td colspan="10" class="loading">${t('common.loadFailedRetry')}</td></tr>`;
            }
        },

        getMyQuestionsCount: async function(search) {
            try {
                const result = await apiGet(`/seed-questions/?skip=0&limit=1000${search ? '&search=' + encodeURIComponent(search) : ''}`);
                return result.length;
            } catch (error) {
                return 0;
            }
        },

        editQuestion: async function(id) {
            try {
                const question = await apiGet(`/seed-questions/${id}`);
                editingQuestionId = id;

                // 填充表单
                const editQuestionId = container.querySelector('#editQuestionId');
                const editQuestion = container.querySelector('#editQuestion');
                const editType = container.querySelector('#editType');
                const editSubtype = container.querySelector('#editSubtype');
                const editSpeciesOrDomain = container.querySelector('#editSpeciesOrDomain');
                const editModel = container.querySelector('#editModel');
                const editDate = container.querySelector('#editDate');
                const editIsVerified = container.querySelector('#editIsVerified');

                if (editQuestionId) editQuestionId.value = id;
                if (editQuestion) editQuestion.value = question.question;
                if (editType) editType.value = question.type;
                if (editSpeciesOrDomain) editSpeciesOrDomain.value = question.species_or_domain || '';
                if (editModel) editModel.value = question.model || '';
                if (editDate) editDate.value = question.date ? question.date.split('T')[0] : '';
                if (editIsVerified) editIsVerified.checked = question.is_verified;

                // 更新亚类选项
                this.updateSubtypes({ target: editType });

                // 等待亚类选项更新后再设置值
                setTimeout(() => {
                    if (editSubtype) editSubtype.value = question.subtype;
                }, 100);

                // 显示模态框
                const modal = container.querySelector('#editModal');
                if (modal) modal.classList.add('active');
            } catch (error) {
                console.error('加载问题失败:', error);
                showError(t('error.loadQuestionFailedRetry'));
            }
        },

        initEditModal: function() {
            const modal = container.querySelector('#editModal');
            if (!modal) return;

            const closeBtn = container.querySelector('#editModalClose');
            const cancelBtn = container.querySelector('#editModalCancel');
            const submitBtn = container.querySelector('#editModalSubmit');
            const editTypeSelect = container.querySelector('#editType');

            if (closeBtn) {
                closeBtn.addEventListener('click', () => {
                    modal.classList.remove('active');
                    editingQuestionId = null;
                });
            }

            if (cancelBtn) {
                cancelBtn.addEventListener('click', () => {
                    modal.classList.remove('active');
                    editingQuestionId = null;
                });
            }

            if (editTypeSelect) {
                editTypeSelect.addEventListener('change', (e) => {
                    this.updateSubtypes(e);
                });
            }

            if (submitBtn) {
                submitBtn.addEventListener('click', () => {
                    this.handleEditSubmit();
                });
            }
        },

        handleEditSubmit: async function() {
            if (!editingQuestionId) return;

            const submitBtn = container.querySelector('#editModalSubmit');
            const originalText = submitBtn ? submitBtn.textContent : t('common.save');

            try {
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.textContent = t('common.saving');
                }

                const formData = {
                    question: container.querySelector('#editQuestion')?.value.trim() || '',
                    type: container.querySelector('#editType')?.value || '',
                    subtype: container.querySelector('#editSubtype')?.value || '',
                    species_or_domain: container.querySelector('#editSpeciesOrDomain')?.value.trim() || '',
                    model: container.querySelector('#editModel')?.value.trim() || '',
                    date: container.querySelector('#editDate')?.value || '',
                    is_verified: container.querySelector('#editIsVerified')?.checked
                };

                // 验证必填字段
                if (!formData.question || !formData.type || !formData.subtype ||
                    !formData.species_or_domain || !formData.model || !formData.date) {
                    showError(t('common.pleaseFillRequiredFields'));
                    return;
                }

                await apiPut(`/seed-questions/${editingQuestionId}`, formData);

                showSuccess(t('error.updateSuccess'));
                const modal = container.querySelector('#editModal');
                if (modal) modal.classList.remove('active');
                editingQuestionId = null;

                // 刷新列表
                this.loadMyQuestions();

            } catch (error) {
                console.error(t('error.updateFailed') + ':', error);
                showError(error.message || t('error.updateFailedRetry'));
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        },

        deleteQuestion: async function(id) {
            if (!confirm(t('common.deleteConfirmMessage'))) {
                return;
            }

            try {
                await apiDelete(`/seed-questions/${id}`);
                showSuccess(t('error.deleteSuccess'));
                this.loadMyQuestions();
            } catch (error) {
                console.error(t('error.deleteFailed') + ':', error);
                showError(error.message || t('error.deleteFailedRetry'));
            }
        },

        showAddModal: function() {
            const modal = container.querySelector('#addModal');
            if (modal) {
                this.resetAddForm();
                modal.classList.add('active');
            }
        },

        initAddModal: function() {
            const modal = container.querySelector('#addModal');
            if (!modal) return;

            const closeBtn = container.querySelector('#addModalClose');
            const cancelBtn = container.querySelector('#addModalCancel');
            const resetBtn = container.querySelector('#addModalReset');
            const submitBtn = container.querySelector('#addModalSubmit');
            const addTypeSelect = container.querySelector('#addType');

            if (closeBtn) {
                closeBtn.addEventListener('click', () => {
                    modal.classList.remove('active');
                    this.resetAddForm();
                });
            }

            if (cancelBtn) {
                cancelBtn.addEventListener('click', () => {
                    modal.classList.remove('active');
                    this.resetAddForm();
                });
            }

            if (resetBtn) {
                resetBtn.addEventListener('click', () => {
                    this.resetAddForm();
                });
            }

            if (addTypeSelect) {
                addTypeSelect.addEventListener('change', (e) => {
                    this.updateSubtypes(e);
                });
            }

            if (submitBtn) {
                submitBtn.addEventListener('click', () => {
                    this.handleAddSubmit();
                });
            }
        },

        resetAddForm: function() {
            const form = container.querySelector('#addQuestionForm');
            if (form) {
                form.reset();
            }
            const addSubtype = container.querySelector('#addSubtype');
            if (addSubtype) {
                addSubtype.innerHTML = '<option value="">' + t('error.selectTypeFirst') + '</option>';
            }
        },

        handleAddSubmit: async function() {
            const submitBtn = container.querySelector('#addModalSubmit');
            const originalText = submitBtn ? submitBtn.textContent : t('common.submit');

            try {
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.textContent = t('common.submitting');
                }

                const formData = {
                    question: container.querySelector('#addQuestion')?.value.trim() || '',
                    type: container.querySelector('#addType')?.value || '',
                    subtype: container.querySelector('#addSubtype')?.value || '',
                    species_or_domain: container.querySelector('#addSpeciesOrDomain')?.value.trim() || '',
                    model: container.querySelector('#addModel')?.value.trim() || '',
                    date: container.querySelector('#addDate')?.value || '',
                    is_verified: container.querySelector('#addIsVerified')?.checked
                };

                // 验证必填字段
                if (!formData.question || !formData.type || !formData.subtype ||
                    !formData.species_or_domain || !formData.model || !formData.date) {
                    showError(t('common.pleaseFillRequiredFields'));
                    return;
                }

                await apiPost('/seed-questions/', formData);

                showSuccess(t('error.submitSuccess'));
                const modal = container.querySelector('#addModal');
                if (modal) modal.classList.remove('active');
                this.resetAddForm();

                // 刷新列表
                this.loadMyQuestions();

            } catch (error) {
                console.error(t('error.submitFailed') + ':', error);
                showError(error.message || t('error.submitFailedRetry'));
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        },

        formatDate: function(dateString) {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleDateString('zh-CN');
        },

        formatDateTime: function(dateString) {
            if (!dateString) return '-';
            const date = new Date(dateString);
            return date.toLocaleString('zh-CN');
        },

        showImportCsvModal: function() {
            const modal = container.querySelector('#importCsvModal');
            if (modal) {
                this.resetImportCsvForm();
                modal.classList.add('active');
            }
        },

        initImportCsvModal: function() {
            const modal = container.querySelector('#importCsvModal');
            if (!modal) return;

            const closeBtn = container.querySelector('#importCsvModalClose');
            const cancelBtn = container.querySelector('#importCsvModalCancel');
            const submitBtn = container.querySelector('#importCsvModalSubmit');

            if (closeBtn) {
                closeBtn.addEventListener('click', () => {
                    modal.classList.remove('active');
                    this.resetImportCsvForm();
                });
            }

            if (cancelBtn) {
                cancelBtn.addEventListener('click', () => {
                    modal.classList.remove('active');
                    this.resetImportCsvForm();
                });
            }

            if (submitBtn) {
                submitBtn.addEventListener('click', () => {
                    this.handleImportCsvSubmit();
                });
            }
        },

        resetImportCsvForm: function() {
            const fileInput = container.querySelector('#csvFileInput');
            const resultDiv = container.querySelector('#importResult');
            if (fileInput) {
                fileInput.value = '';
            }
            if (resultDiv) {
                resultDiv.classList.add('hidden');
                resultDiv.innerHTML = '';
            }
        },

        handleImportCsvSubmit: async function() {
            const fileInput = container.querySelector('#csvFileInput');
            const submitBtn = container.querySelector('#importCsvModalSubmit');
            const resultDiv = container.querySelector('#importResult');
            const modal = container.querySelector('#importCsvModal');

            if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
                showError(t('error.selectCsvFile'));
                return;
            }

            const file = fileInput.files[0];
            if (!file.name.endsWith('.csv')) {
                showError(t('error.onlyCsvFormat'));
                return;
            }

            const originalText = submitBtn ? submitBtn.textContent : t('error.importRecords');

            try {
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.textContent = t('error.importing');
                }

                // 显示结果区域
                if (resultDiv) {
                    resultDiv.classList.remove('hidden');
                    resultDiv.innerHTML = '<div class="loading">' + t('common.loading') + '</div>';
                }

                // 上传文件
                const result = await apiUploadFile('/seed-questions/import', file);

                // 显示导入结果
                if (resultDiv) {
                    const successCount = result.imported_count || 0;
                    const failedCount = result.failed_count || 0;
                    const totalRows = result.total_rows || 0;
                    const errors = result.errors || [];

                    let resultHtml = `
                        <div class="import-result-content">
                            <h4>${t('seedQuestion.importCompleteTitle')}</h4>
                            <div class="import-stats">
                                <div class="stat-item">
                                    <span class="stat-label">${t('seedQuestion.totalRowsLabel')}</span>
                                    <span class="stat-value">${totalRows}</span>
                                </div>
                                <div class="stat-item stat-success">
                                    <span class="stat-label">${t('seedQuestion.successImportedLabel')}</span>
                                    <span class="stat-value">${successCount}</span>
                                </div>
                                <div class="stat-item stat-error">
                                    <span class="stat-label">${t('seedQuestion.failedRowsLabel')}</span>
                                    <span class="stat-value">${failedCount}</span>
                                </div>
                            </div>
                    `;

                    if (errors.length > 0) {
                        resultHtml += `
                            <div class="import-errors">
                                <h5>${t('seedQuestion.errorInfoTitle')}</h5>
                                <ul class="error-list">
                                    ${errors.map(error => `<li>${escapeHtml(error)}</li>`).join('')}
                                </ul>
                            </div>
                        `;
                    }

                    resultHtml += '</div>';

                    resultDiv.innerHTML = resultHtml;

                    // 如果导入成功，延迟关闭模态框并刷新列表
                    if (successCount > 0) {
                        setTimeout(() => {
                            if (modal) modal.classList.remove('active');
                            this.resetImportCsvForm();
                            this.loadMyQuestions();
                            showSuccess(t('error.importSuccess', { count: successCount }));
                        }, 2000);
                    } else {
                        showError(t('error.importFailedNoRecords'));
                    }
                }

            } catch (error) {
                console.error(t('error.importFailedRetry') + ':', error);
                if (resultDiv) {
                    resultDiv.classList.remove('hidden');
                    resultDiv.innerHTML = `
                        <div class="import-result-content">
                            <h4 class="text-error">${t('seedQuestion.importFailedTitle')}</h4>
                            <p class="error-message">${escapeHtml(error.message || t('error.importFailedRetry'))}</p>
                        </div>
                    `;
                }
                showError(error.message || t('error.importFailedRetry'));
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = originalText;
                }
            }
        },

        showSeedQuestionUsage: function() {
            const usageContent = `
                <div style="max-width: 800px; line-height: 1.6;">
                    <div style="margin-bottom: 20px;">
                        <h3 style="color: #333; border-bottom: 2px solid #2196F3; padding-bottom: 8px;">
                            ${t('seedQuestion.usageGuideTitle')}
                        </h3>
                        <div style="background: #f5f5f5; padding: 15px; border-radius: 5px; margin-top: 10px;">
                            <h4 style="margin-top: 0; color: #2196F3;">${t('seedUsage.s1Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('seedUsage.s1i1')}</li>
                                <li>${t('seedUsage.s1i2')}</li>
                                <li>${t('seedUsage.s1i3')}</li>
                                <li>${t('seedUsage.s1i4')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('seedUsage.s2Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('seedUsage.s2i1')}</li>
                                <li><strong>${t('seedUsage.s2i2Label')}</strong> ${t('seedUsage.s2i2Text')}</li>
                                <li><strong>${t('seedUsage.s2i3Label')}</strong> ${t('seedUsage.s2i3Text')}</li>
                                <li>${t('seedUsage.s2i4')}</li>
                                <li>${t('seedUsage.s2i5')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('seedUsage.s3Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('seedUsage.s3i1')}</li>
                                <li>${t('seedUsage.s3i2')}</li>
                                <li>${t('seedUsage.s3i3')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('seedUsage.s4Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('seedUsage.s4i1')}</li>
                                <li>${t('seedUsage.s4i2')}</li>
                                <li>${t('seedUsage.s4i3')}</li>
                                <li>${t('seedUsage.s4i4')}</li>
                                <li>${t('seedUsage.s4i5')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('seedUsage.s5Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li><strong>${t('seedUsage.s5i1Label')}</strong> ${t('seedUsage.s5i1Text')}</li>
                                <li><strong>${t('seedUsage.s5i2Label')}</strong> ${t('seedUsage.s5i2Text')}</li>
                                <li>${t('seedUsage.s5i3')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('seedUsage.s6Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li><strong>${t('seedUsage.s6i1Label')}</strong> ${t('seedUsage.s6i1Text')}</li>
                                <li><strong>${t('seedUsage.s6i2Label')}</strong> ${t('seedUsage.s6i2Text')}</li>
                                <li><strong>${t('seedUsage.s6i3Label')}</strong> ${t('seedUsage.s6i3Text')}</li>
                                <li><strong>${t('seedUsage.s6i4Label')}</strong> ${t('seedUsage.s6i4Text')}</li>
                            </ul>

                            <h4 style="margin-top: 15px; color: #2196F3;">${t('seedUsage.s7Title')}</h4>
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li>${t('seedUsage.s7i1')}</li>
                                <li>${t('seedUsage.s7i2')}</li>
                                <li>${t('seedUsage.s7i3')}</li>
                            </ul>
                        </div>
                    </div>

                    <div style="margin-bottom: 20px;">
                        <h3 style="color: #333; border-bottom: 2px solid #FF9800; padding-bottom: 8px;">
                            ${t('seedUsage.tipsTitle')}
                        </h3>
                        <div style="background: #fff3cd; padding: 15px; border-radius: 5px; border-left: 4px solid #FF9800; margin-top: 10px;">
                            <ul style="margin: 10px 0; padding-left: 20px;">
                                <li><strong>${t('seedUsage.tip1Label')}</strong> ${t('seedUsage.tip1Text')}</li>
                                <li><strong>${t('seedUsage.tip2Label')}</strong> ${t('seedUsage.tip2Text')}</li>
                                <li><strong>${t('seedUsage.tip3Label')}</strong> ${t('seedUsage.tip3Text')}</li>
                                <li><strong>${t('seedUsage.tip4Label')}</strong> ${t('seedUsage.tip4Text')}</li>
                                <li><strong>${t('seedUsage.tip5Label')}</strong> ${t('seedUsage.tip5Text')}</li>
                                <li><strong>${t('seedUsage.tip6Label')}</strong> ${t('seedUsage.tip6Text')}</li>
                            </ul>
                        </div>
                    </div>
                </div>
            `;

            openModal(t('seedQuestion.usageGuideTitle'), usageContent, null, true);
        }
    };

    // 导出到全局
    window.UserSeedQuestion = UserSeedQuestion;
})();
