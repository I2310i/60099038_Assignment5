import * as business from './business.js'
import {timingSafeEqual} from 'node:crypto'

export const SESSION_COOKIE = 'laundry_session'

/** Build consistent cookie flags. @returns {object} Cookie settings shared by set and clear. */
function cookieOptions() {
    return {httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/'}
}

/**
 * Read only this application's cookie, tolerating malformed percent encoding.
 * @param {import('express').Request} req The incoming request.
 * @returns {string|undefined} The decoded cookie token.
 */
function cookieToken(req) {
    for (const pair of (req.headers.cookie || '').split(';')) {
        const separator = pair.indexOf('=')
        if (separator >= 0 && pair.slice(0, separator).trim() === SESSION_COOKIE) {
            try {
                return decodeURIComponent(pair.slice(separator + 1).trim())
            } catch {
                return undefined
            }
        }
    }
    return undefined
}

/**
 * Send an opaque session token with its ten-minute cookie lifetime.
 * @param {import('express').Response} res The response.
 * @param {string} token The session token.
 * @returns {void}
 */
export function setSessionCookie(res, token) {
    res.cookie(SESSION_COOKIE, token, {...cookieOptions(), maxAge: business.SESSION_DURATION_MS})
}

/** Clear the browser token. @param {import('express').Response} res The response. @returns {void} */
export function clearSessionCookie(res) {
    res.clearCookie(SESSION_COOKIE, cookieOptions())
}

/**
 * Load a MongoDB session into req.session and expose only safe navigation data to views.
 * @param {import('express').Request} req The incoming request.
 * @param {import('express').Response} res The response.
 * @param {Function} next The next Express middleware.
 * @returns {Promise<void>}
 */
export async function loadSession(req, res, next) {
    req.session = null
    res.set('Cache-Control', 'no-store')
    const token = cookieToken(req)
    if (token) {
        const session = await business.getSession(token)
        const user = session ? await business.getSessionUser(session) : null
        if (session && user) {
            req.session = session
            res.locals.currentUser = {email: user.email, role: session.role}
            res.locals.isAuthenticated = true
            res.locals.isStaff = session.role === 'staff'
            res.locals.isCustomer = session.role === 'customer'
            res.locals.csrfToken = session.csrfToken
            setSessionCookie(res, session.token)
        } else {
            await business.endSession(token)
            clearSessionCookie(res)
        }
    }
    next()
}

/** Require a session. @param {object} req Request. @param {object} res Response. @param {Function} next Next middleware. */
export function requireLogin(req, res, next) {
    if (!req.session) {
        res.redirect('/login')
        return
    }
    next()
}

/** Require staff access. @param {object} req Request. @param {object} res Response. @param {Function} next Next middleware. */
export function requireStaff(req, res, next) {
    if (!req.session) {
        res.redirect('/login')
    } else if (req.session.role !== 'staff') {
        res.status(403).render('error', {title: 'Access denied', message: 'This page is available to staff only.'})
    } else {
        next()
    }
}

/** Require customer access. @param {object} req Request. @param {object} res Response. @param {Function} next Next middleware. */
export function requireCustomer(req, res, next) {
    if (!req.session) {
        res.redirect('/login')
    } else if (req.session.role !== 'customer') {
        res.status(403).render('error', {title: 'Access denied', message: 'This page is available to customers only.'})
    } else {
        next()
    }
}

/**
 * Reject staff forms that do not carry this session's request token.
 * @param {object} req The request with its session and parsed form.
 * @param {object} res The response.
 * @param {Function} next The next middleware.
 * @returns {void}
 */
export function requireFormToken(req, res, next) {
    const submitted = req.body?.csrfToken
    const expected = req.session?.csrfToken
    if (typeof submitted !== 'string' || typeof expected !== 'string' ||
        !/^[a-f\d]{64}$/.test(submitted) || submitted.length !== expected.length ||
        !timingSafeEqual(Buffer.from(submitted), Buffer.from(expected))) {
        res.status(403).render('error', {title: 'Invalid form', message: 'Please reopen the form and submit it again.'})
        return
    }
    next()
}
