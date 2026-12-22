# Authorization Matrix

| Actor / Grant | Study Read | Study Write | Case Read | Case Edit | Implant Read | Implant Write | Nerve Read | Report List / PDF | Report Generate | Share / Revoke | Approval Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Owner** | YES | YES | YES | YES | YES | YES | YES | YES | YES | YES | NO (unless DPJP) |
| **Student (Owner)** | YES | YES | YES | YES | YES | YES | YES | YES | YES | NO | NO |
| **Assigned DPJP** | YES | NO | YES | NO | YES | NO | YES | YES | NO | NO | YES (pending only) |
| **Clinic Admin / Director (same clinic)** | YES | NO | YES | NO | YES | NO | YES | YES | NO | NO | NO |
| **Direct Study Share (`source='direct'`)** | YES | NO (annotate) | NO | NO | YES | NO | YES | NO | NO | NO | NO |
| **Case Share (`implant=ON, reports=ON`)** | YES | NO | YES | NO | YES | NO | YES | YES | NO | NO | NO |
| **Case Share (`implant=ON, reports=OFF`)** | YES | NO | YES | NO | YES | NO | YES | NO (`403`) | NO | NO | NO |
| **Case Share (`implant=OFF, reports=ON`)** | YES | NO | YES | NO | NO (`403`) | NO | NO (`403`) | YES | NO | NO | NO |
| **Case Share (`implant=OFF, reports=OFF`)** | YES | NO | YES | NO | NO (`403`) | NO | NO (`403`) | NO (`403`) | NO | NO | NO |
| **Unauthorized User** | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO | NO |
