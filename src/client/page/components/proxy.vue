<template>
  <section class="proxy-main">
    <div class="proxy-status">
      <h3>{{ $t('proxyStatus') }}</h3>
      <div class="status-info">
        <span class="status-badge running">● {{ $t('proxyRunning') }}</span>
        <span class="status-port">{{ $t('proxyPort') }}: <strong>{{ proxyPort }}</strong></span>
      </div>
      <div class="proxy-tip">
        {{ $t('proxyTip') }}
        <code>localhost:{{ proxyPort }}</code>
      </div>
      <el-button type="success" @click="downloadCACert" style="margin-top: 12px;">
        {{ $t('downloadCA') }}
      </el-button>
    </div>

    <div class="proxy-rules">
      <h3>{{ $t('injectRules') }}</h3>
      <div class="add-domain">
        <input
          v-model="newDomain"
          :placeholder="$t('domainPlaceholder')"
          class="domain-input"
          @keyup.enter="addDomain"
        />
        <el-button type="primary" @click="addDomain">{{ $t('addDomain') }}</el-button>
      </div>
      <el-table :data="domains" style="margin-top: 16px;">
        <el-table-column prop="domain" :label="$t('domain')" />
        <el-table-column :label="$t('action')" width="120">
          <template #default="{ row }">
            <el-button type="danger" size="small" @click="removeDomain(row.domain)">
              {{ $t('deleteDomain') }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="domains.length === 0" class="empty-tip">
        {{ $t('noRules') }}
      </div>
    </div>

    <div class="proxy-logs">
      <div class="logs-header">
        <h3>{{ $t('accessLogs') }}</h3>
        <el-button type="default" size="small" @click="getLogs">{{ $t('refresh') }}</el-button>
      </div>
      <el-table :data="logs" style="margin-top: 12px;" :row-class-name="logRowClass">
        <el-table-column :label="$t('logStatus')" width="70" align="center">
          <template #default="{ row }">
            <span class="inject-icon" :title="row.injected ? $t('injected') : $t('notInjected')">
              {{ row.injected ? '✅' : '⚪' }}
            </span>
          </template>
        </el-table-column>
        <el-table-column :label="$t('logProtocol')" width="90" align="center">
          <template #default="{ row }">
            <span :class="['protocol-tag', row.protocol === 'HTTPS' ? 'https' : 'http']">
              {{ row.protocol }}
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="hostname" :label="$t('logHostname')" width="220" />
        <el-table-column prop="path" :label="$t('logPath')" show-overflow-tooltip />
        <el-table-column :label="$t('time')" width="170">
          <template #default="{ row }">
            {{ formatTime(row.time) }}
          </template>
        </el-table-column>
        <el-table-column :label="$t('action')" width="130" align="center">
          <template #default="{ row }">
            <el-button
              v-if="!row.injected"
              type="primary"
              size="small"
              @click="quickAddDomain(row.hostname)"
            >
              {{ $t('quickAdd') }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div v-if="logs.length === 0" class="empty-tip">
        {{ $t('noLogs') }}
      </div>
    </div>
  </section>
</template>

<script>
import dayjs from 'dayjs';

export default {
  data() {
    return {
      proxyPort: '',
      newDomain: '',
      domains: [],
      logs: [],
      logsTimer: null,
    };
  },
  mounted() {
    this.getStatus();
    this.getRules();
    this.getLogs();
    this.logsTimer = setInterval(this.getLogs, 3000);
  },
  beforeUnmount() {
    if (this.logsTimer) {
      clearInterval(this.logsTimer);
    }
  },
  methods: {
    formatTime(ts) {
      return dayjs(Number(ts)).format('YYYY-MM-DD HH:mm:ss');
    },
    logRowClass({ row }) {
      return row.injected ? 'row-injected' : 'row-not-injected';
    },
    getStatus() {
      const url = `${process.env.DEBUG_HOST}/remote/debug/proxy/status`;
      fetch(url).then(res => res.json()).then(data => {
        this.proxyPort = data.proxyPort;
      }).catch(() => {});
    },
    getRules() {
      const url = `${process.env.DEBUG_HOST}/remote/debug/proxy/rules`;
      fetch(url).then(res => res.json()).then(data => {
        this.domains = (data.domains || []).map(d => ({ domain: d }));
      }).catch(() => {});
    },
    getLogs() {
      const url = `${process.env.DEBUG_HOST}/remote/debug/proxy/logs`;
      fetch(url).then(res => res.json()).then(data => {
        this.logs = data.logs || [];
      }).catch(() => {});
    },
    addDomain() {
      const domain = this.newDomain.trim();
      if (!domain) return;
      this._addDomainRequest(domain).then(() => {
        this.newDomain = '';
      });
    },
    quickAddDomain(hostname) {
      const input = prompt(this.$t('quickAddPrompt'), hostname);
      if (input === null) return; // cancelled
      const domain = input.trim();
      if (!domain) return;
      this._addDomainRequest(domain);
    },
    _addDomainRequest(domain) {
      const url = `${process.env.DEBUG_HOST}/remote/debug/proxy/rules`;
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
      }).then(res => res.json()).then(data => {
        this.domains = (data.domains || []).map(d => ({ domain: d }));
      }).catch(() => {});
    },
    removeDomain(domain) {
      const url = `${process.env.DEBUG_HOST}/remote/debug/proxy/rules`;
      fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
      }).then(res => res.json()).then(data => {
        this.domains = (data.domains || []).map(d => ({ domain: d }));
      }).catch(() => {});
    },
    downloadCACert() {
      const url = `${process.env.DEBUG_HOST}/remote/debug/proxy/ca-cert`;
      window.open(url);
    },
  },
};
</script>

<style>
.proxy-main {
  padding: 16px 32px;
}

.proxy-status {
  background: #f0f9eb;
  border: 1px solid #e1f3d8;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 24px;
}

.proxy-status h3 {
  margin: 0 0 12px 0;
  font-size: 16px;
}

.status-info {
  display: flex;
  align-items: center;
  gap: 24px;
  margin-bottom: 8px;
}

.status-badge {
  font-weight: bold;
}

.status-badge.running {
  color: #67c23a;
}

.status-port {
  color: #606266;
}

.proxy-tip {
  color: #909399;
  font-size: 13px;
  margin-top: 8px;
}

.proxy-tip code {
  background: #f5f7fa;
  padding: 2px 6px;
  border-radius: 3px;
  font-family: monospace;
  color: #e6a23c;
}

.proxy-rules {
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 20px;
  margin-bottom: 24px;
}

.proxy-rules h3 {
  margin: 0 0 16px 0;
  font-size: 16px;
}

.add-domain {
  display: flex;
  gap: 12px;
  align-items: center;
}

.domain-input {
  flex: 1;
  height: 32px;
  padding: 0 12px;
  border: 1px solid #dcdfe6 !important;
  border-radius: 4px;
  font-size: 14px;
  outline: none;
  box-sizing: border-box;
  background: #fff;
  position: relative !important;
}

.domain-input:focus {
  border-color: #409eff !important;
}

.proxy-logs {
  background: #fff;
  border: 1px solid #ebeef5;
  border-radius: 8px;
  padding: 20px;
}

.logs-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.logs-header h3 {
  margin: 0;
  font-size: 16px;
}

.inject-icon {
  font-size: 16px;
  cursor: default;
}

.protocol-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 3px;
  font-size: 12px;
  font-weight: bold;
}

.protocol-tag.https {
  background: #ecf5ff;
  color: #409eff;
}

.protocol-tag.http {
  background: #f5f7fa;
  color: #909399;
}

.row-injected {
  background-color: #f0f9eb !important;
}

.empty-tip {
  text-align: center;
  color: #909399;
  padding: 32px 0;
  font-size: 14px;
}
</style>
