import sys, json, urllib.request
code = open(sys.argv[1], encoding='utf-8').read()
body = {"objectPath":"/Script/PythonScriptPlugin.Default__PythonScriptLibrary","functionName":"ExecutePythonCommandEx",
        "parameters":{"PythonCommand":code,"ExecutionMode":"ExecuteFile","FileExecutionScope":"Public"},"generateTransaction":False}
req = urllib.request.Request("http://localhost:30010/remote/object/call", data=json.dumps(body).encode(), method="PUT", headers={"Content-Type":"application/json"})
r = json.loads(urllib.request.urlopen(req, timeout=600).read())
print(r.get("ReturnValue"))
for l in r.get("LogOutput",[]): print(l.get("Output"))
