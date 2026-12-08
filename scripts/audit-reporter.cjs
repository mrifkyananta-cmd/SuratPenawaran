const fs = require('node:fs')
const path = require('node:path')
module.exports = class AuditReporter {
  onBegin() { this.results = [] }
  onTestEnd(test, result) {
    this.results.push({ title: test.title, status: result.status, durationMs: result.duration, errors: result.errors.map(error => error.message) })
    const target = path.join(__dirname, '..', 'tmp', 'proposal-test-results.json')
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, JSON.stringify(this.results, null, 2))
    console.log(`[AUDIT ${result.status}] ${test.title}`)
  }
}
