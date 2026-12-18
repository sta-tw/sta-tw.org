ALTER TABLE portfolios DROP CONSTRAINT portfolios_visibility_check;
ALTER TABLE portfolios ADD CONSTRAINT portfolios_visibility_check
    CHECK (visibility IN ('private', 'exchange', 'public', 'public_exchange'));

CREATE FUNCTION portfolio_verified_cohort(member_id uuid, cohort smallint)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM accounts a
        WHERE a.id = member_id AND a.account_status = 'active'
          AND a.identity_status IN ('student', 'senior')
          AND (
            EXISTS (
                SELECT 1 FROM student_verifications v
                WHERE v.account_id = a.id AND v.academic_year = cohort
                  AND v.status = 'active' AND v.expires_at > CURRENT_TIMESTAMP
            )
            OR EXISTS (
                SELECT 1 FROM account_discord_links l
                CROSS JOIN LATERAL (
                    SELECT c.detected_roles, c.lookup_status
                    FROM discord_role_verification_checks c
                    WHERE c.account_id = l.account_id AND c.checked_at >= l.created_at
                    ORDER BY c.checked_at DESC, c.id DESC LIMIT 1
                ) latest
                WHERE l.account_id = a.id AND latest.lookup_status = 'matched'
                  AND latest.detected_roles @> jsonb_build_array(jsonb_build_object('academic_year', cohort))
            )
          )
    );
$$;

CREATE FUNCTION portfolio_exchange_share(member_id uuid, cohort smallint)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM portfolios p
        WHERE p.account_id = member_id AND p.review_status = 'approved'
          AND p.visibility IN ('exchange', 'public_exchange')
          AND (cohort = 0 OR p.academic_year = cohort)
          AND portfolio_verified_cohort(member_id, p.academic_year)
    );
$$;
