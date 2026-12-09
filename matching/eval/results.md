# Matching evaluation results

## Summary

- Labelled pairs: 50
- Scored pairs (non-null): 40
- Null-score pairs: 10

**Exact agreement: 50.0% (20/40)**

Chance agreement: 41.2% · Cohen's kappa: 0.15

Score bands: good ≥ 70, partial ≥ 40, poor < 40

## Confusion matrix

Rows = human label, columns = matcher band.

| label \ band | good | partial | poor |
|---|---|---|---|
| **good** | 2 | 4 | 2 |
| **partial** | 0 | 4 | 9 |
| **poor** | 0 | 5 | 14 |

## Mean score per label

| label | mean score |
|---|---|
| good | 52.1 |
| partial | 18.5 |
| poor | 20.2 |

## Null-score pairs

These ads had no must-have skills extracted; the matcher returns no score.

| cv | ad | label | note |
|---|---|---|---|
| 001_junior_developer_fi.txt | 004_greenhouse_principal_engineer_platform.txt | poor | seniority |
| 001_junior_developer_fi.txt | 006_greenhouse_internal_communications_employer_br.txt | partial |  |
| 002_senior_data_scientist_en.txt | 004_greenhouse_principal_engineer_platform.txt | poor | seniority |
| 002_senior_data_scientist_en.txt | 006_greenhouse_internal_communications_employer_br.txt | partial |  |
| 003_devops_engineer_en.txt | 004_greenhouse_principal_engineer_platform.txt | poor |  |
| 003_devops_engineer_en.txt | 006_greenhouse_internal_communications_employer_br.txt | partial |  |
| 004_fullstack_developer_mixed.txt | 004_greenhouse_principal_engineer_platform.txt | poor | seniority |
| 004_fullstack_developer_mixed.txt | 006_greenhouse_internal_communications_employer_br.txt | partial |  |
| 005_embedded_engineer_en.txt | 004_greenhouse_principal_engineer_platform.txt | poor |  |
| 005_embedded_engineer_en.txt | 006_greenhouse_internal_communications_employer_br.txt | partial |  |

## Disagreements

| cv | ad | label | band | score | note |
|---|---|---|---|---|---|
| 001_junior_developer_fi.txt | 003_greenhouse_ai_full_stack_developer.txt | good | partial | 40.0 | seniority |
| 001_junior_developer_fi.txt | 007_greenhouse_engineering_manager_chat_platform.txt | partial | poor | 0.0 | seniority |
| 002_senior_data_scientist_en.txt | 001_greenhouse_ai_architect.txt | good | poor | 20.0 |  |
| 002_senior_data_scientist_en.txt | 002_greenhouse_cloud_engineer_aws_azure.txt | partial | poor | 20.0 |  |
| 002_senior_data_scientist_en.txt | 005_greenhouse_senior_ml_biosignal_scientist.txt | good | partial | 53.0 |  |
| 002_senior_data_scientist_en.txt | 007_greenhouse_engineering_manager_chat_platform.txt | partial | poor | 7.0 |  |
| 003_devops_engineer_en.txt | 001_greenhouse_ai_architect.txt | partial | poor | 25.0 |  |
| 003_devops_engineer_en.txt | 002_greenhouse_cloud_engineer_aws_azure.txt | good | partial | 60.0 |  |
| 003_devops_engineer_en.txt | 003_greenhouse_ai_full_stack_developer.txt | poor | partial | 45.0 |  |
| 003_devops_engineer_en.txt | 008_lever_senior_design_verification_enginee.txt | partial | poor | 0.0 |  |
| 003_devops_engineer_en.txt | 009_lever_member_of_technical_staff_data_scie.txt | poor | partial | 60.0 | seniority |
| 004_fullstack_developer_mixed.txt | 001_greenhouse_ai_architect.txt | partial | poor | 10.0 |  |
| 004_fullstack_developer_mixed.txt | 002_greenhouse_cloud_engineer_aws_azure.txt | partial | poor | 0.0 |  |
| 004_fullstack_developer_mixed.txt | 003_greenhouse_ai_full_stack_developer.txt | good | partial | 40.0 |  |
| 004_fullstack_developer_mixed.txt | 007_greenhouse_engineering_manager_chat_platform.txt | partial | poor | 0.0 |  |
| 004_fullstack_developer_mixed.txt | 009_lever_member_of_technical_staff_data_scie.txt | poor | partial | 60.0 |  |
| 004_fullstack_developer_mixed.txt | 010_teamtailor_senior_cloud_devops_engineer.txt | poor | partial | 53.0 |  |
| 005_embedded_engineer_en.txt | 003_greenhouse_ai_full_stack_developer.txt | poor | partial | 40.0 |  |
| 005_embedded_engineer_en.txt | 007_greenhouse_engineering_manager_chat_platform.txt | partial | poor | 0.0 |  |
| 005_embedded_engineer_en.txt | 008_lever_senior_design_verification_enginee.txt | good | poor | 9.0 |  |
