module.exports = {
  daemon: true,
  run: [
    {
      method: "shell.run",
      params: {
        env: {
          LIFESCRIBE_ALLOW_LOCAL_EMBED: "1"
        },
        message: [
          "uv run python run.py --host 127.0.0.1 --port {{port}} --no-browser"
        ],
        on: [{
          event: "/(http:\\/\\/[0-9.:]+)/",
          done: true
        }]
      }
    },
    {
      method: "local.set",
      params: {
        url: "{{input.event[1]}}"
      }
    }
  ]
}
