module.exports = {
  run: [
    {
      when: "{{exists('.venv')}}",
      method: "fs.rm",
      params: {
        path: ".venv"
      }
    },
    {
      when: "{{exists('web/node_modules')}}",
      method: "fs.rm",
      params: {
        path: "web/node_modules"
      }
    },
    {
      when: "{{exists('web/dist')}}",
      method: "fs.rm",
      params: {
        path: "web/dist"
      }
    }
  ]
}
