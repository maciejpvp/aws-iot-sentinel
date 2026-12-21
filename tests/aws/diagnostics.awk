# Keep live Terraform output, but persist only recognized fields from the first error.
{ print; fflush() }
/^Error:/ { errors++ }
errors == 1 {
  if (!resource && match($0, /aws_[a-z0-9_]+\.[a-zA-Z0-9_]+/))
    resource = substr($0, RSTART, RLENGTH)
  if (!operation && match($0, /operation error [a-zA-Z0-9]+: [a-zA-Z0-9]+/))
    operation = substr($0, RSTART + 16, RLENGTH - 16)
  if (!status && match($0, /StatusCode: [0-9][0-9][0-9]/))
    status = substr($0, RSTART + 12, 3)
  if (!code && match($0, /[A-Za-z]+(Exception|Denied|Exceeded|NotFound|Conflict|Failure|Invalid|Error|Limit):/))
    code = substr($0, RSTART, RLENGTH - 1)
  if (tolower($0) ~ /memorysize|memory size|memory_size/) reason = "Lambda memory size"
  else if (tolower($0) ~ /not authorized|access denied|accessdenied/) reason = "Permission denied"
}
END {
  if (!errors) exit
  print "Terraform " phase " failed (" errors " errors)" > report
  if (resource) print "Resource: " resource > report
  if (operation) print "Operation: " operation > report
  if (status) print "HTTP " status > report
  if (code) print "AWS code: " code > report
  if (reason) print "Check: " reason > report
}
