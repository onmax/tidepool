<script setup lang="ts">
import { formRoute } from 'vite-hub/forms/vue'
import type submit from '~~/server/forms/submit'

const { submit: send, data, errors, error, pending, clear } = useFormAction<typeof submit>('submit')
const errorMessage = computed(() => errors.value.url ?? error.value?.message)
// The answer fields can be absent, for example on a retry with the same Idempotency-Key.
const sent = computed(() => {
  const { domain, status } = data.value ?? {}
  return domain && status ? { domain, status } : undefined
})

const STATUS_COPY = {
  'queued': 'queued for scanning. Check back in a minute or two.',
  'recently-scanned': 'already scanned recently.',
  'busy': 'the scanner is at its hourly limit. Try again later.',
} as const
</script>

<template>
  <section aria-labelledby="submit-heading" class="submit">
    <h2 id="submit-heading">submit a site</h2>

    <p v-if="errorMessage" class="status status-error" role="alert">
      {{ errorMessage }}
    </p>

    <div v-if="sent" class="status status-ok" role="status">
      <strong>{{ sent.domain }}</strong>
      {{ STATUS_COPY[sent.status] }}
      <NuxtLink v-if="sent.status === 'recently-scanned'" :to="{ name: 'hits-detail', params: { domain: sent.domain } }">
        see what we know
      </NuxtLink>
    </div>

    <form class="submit-form" method="post" :action="formRoute('submit')" @submit="send">
      <label for="submit-url" class="sr-only">Domain or URL to scan</label>
      <input
        id="submit-url"
        name="url"
        type="text"
        inputmode="url"
        placeholder="example.com"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        :disabled="pending"
        required
        @input="clear('url')"
      >
      <button type="submit" :disabled="pending">
        {{ pending ? 'submitting…' : 'submit' }}
      </button>
    </form>

    <p class="muted hint">
      Spotted a Nuxt site we haven't picked up from the firehose? Drop the URL in.
      Domains scanned in the last 30 days won't be re-scanned.
    </p>
  </section>
</template>

<style scoped>
.submit { margin-top: 2rem; }
.submit h2 { margin-top: 0; }

.submit-form { display: flex; gap: 0.5rem; flex-wrap: wrap; margin: 0.75rem 0 0.5rem; }
.submit-form input {
  flex: 1 1 320px;
  min-width: 0;
  padding: 0.6rem 0.75rem;
  background: var(--bg);
  color: var(--fg);
  border: 1px solid var(--border);
  border-radius: 3px;
  font: inherit;
}
.submit-form input:focus-visible {
  border-color: var(--accent);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
.submit-form button {
  padding: 0.6rem 1.1rem;
  background: var(--accent);
  color: #062b1c;
  border: 1px solid var(--accent);
  border-radius: 3px;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.submit-form button:disabled { opacity: 0.6; cursor: progress; }
.submit-form button:hover:not(:disabled) { filter: brightness(1.1); }

.status { margin: 0.5rem 0; padding: 0.6rem 0.85rem; border: 1px solid var(--border); border-radius: 3px; font-size: 0.9rem; }
.status-ok { border-color: var(--accent); background: var(--accent-dim); }
.status-error { border-color: #c64; color: #ffb29a; background: rgba(255, 90, 60, 0.08); }
.status a { margin-left: 0.4rem; }

.hint { font-size: 0.85rem; margin: 0; }
</style>
