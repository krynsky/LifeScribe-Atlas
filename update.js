module.exports = {
  run: [
    {
      method: "shell.run",
      params: {
        message: [
          "git pull",
          "uv sync"
        ]
      }
    },
    {
      method: "shell.run",
      params: {
        path: "web",
        message: [
          "npm install",
          "npm run build"
        ]
      }
    }
  ]
}
