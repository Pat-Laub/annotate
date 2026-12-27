// reveal.js multiplexing: several devices showing one deck in step.
//
// There are two views. A presenter's can change what everyone sees -- the
// slide, the overview, the ink -- and any number can be open at once, all
// keeping in step. A student's (`?project`) only follows: it needs no sign-in,
// and one moved by hand stops following until it is asked to return.
//
// With neither, this contacts no server at all, which is how the published
// decks stay ordinary. Inside the revealjs-presenter iPad app it also talks on a
// BroadcastChannel, which the app bridges between its two web views. Ordinary
// browser tabs stay out of it, so two tabs of one deck sit on different slides.
window.RevealMultiplex = {
	id: 'multiplex',

	// Consumers may supply their relay as Reveal's `multiplexRelay.server`
	// setting. Not `multiplex`: Quarto reserves that key, and switches its own
	// bundled multiplex plugin on for any deck that sets it, which then opens a
	// socket to a public relay of its own.
	// The public extension is otherwise inert rather than assuming a server.
	server: null,

	init: function ( deck ) {
		// The speaker view holds two more copies of this deck in iframes of the
		// same origin -- one of them showing the *next* slide. Left to talk, the
		// upcoming one would tell every window to move on, and the deck would walk
		// itself through to the end.
		if ( window.top !== window.self || /receiver/i.test( location.search ) ) return;

		// A stray device left on last week's deck would otherwise apply this
		// deck's slide indices to different content and look plausible doing it,
		// so every message carries the path it came from.
		var path = location.pathname;

		var EVENTS = [ 'slidechanged', 'fragmentshown', 'fragmenthidden', 'overviewshown',
			'overviewhidden', 'paused', 'resumed' ];

		/* ------------------------------ the role ------------------------------ */
		// The course site hands the lecturer's session its credentials in the page
		// itself, on `?present`: no login page, no 180-day token sitting in a
		// browser, and nothing to have set up on the right device beforehand. The
		// localStorage pair is the older path and still works.
		//
		// `?project` is the student's view, and wins over any credentials: it
		// follows and puts nothing out.
		var projected = false;
		try { projected = new URLSearchParams( location.search ).has( 'project' ); } catch ( e ) {}

		var handed = window.__multiplex || {};
		var role = handed.role, token = handed.token;
		if ( !role || !token ) {
			try {
				role = localStorage.getItem( 'multiplex-role' );
				token = localStorage.getItem( 'multiplex-token' );
			} catch ( e ) {}              // storage blocked: behave as an ordinary deck
		}
		if ( ( role !== 'presenter' && role !== 'audience' ) || !token ) {
			role = null;
			token = null;
		}
		if ( projected && role !== 'audience' ) {
			role = 'audience';
			token = null;                 // this window was not signed in as one
		}

		// The audience view's bare chrome: this screen is being watched rather
		// than written on, whichever way it was told so.
		if ( role === 'audience' ) document.documentElement.classList.add( 'multiplex-audience' );

		// The two views look alike, so each window says which it is as it opens and
		// then goes away again: a projected screen is not to carry a permanent
		// caption.
		if ( role ) sayMode( role === 'presenter' ? 'Presenting' : 'Following the presenter' );

		/* ------------------------------ in step ------------------------------- */
		// Every message says when the slide it carries was chosen, and a window
		// moves only for a later choice than the one it is showing. So a device
		// that has just joined can say where it is without moving anybody: until
		// someone changes slide the one opened first counts as latest, and a
		// student's window has chosen nothing.
		var at = role === 'audience' ? -Infinity : -Date.now();

		// Set while a message is being applied, because applying one moves this
		// deck, and moving this deck is what sends messages. Without it a slide
		// change comes back as an echo a moment after the next one, and the two
		// windows walk backwards over each other.
		var applying = false;

		var transports = [], questions = [], replyTo, joining = false;

		// Announce what this window shows, on every transport it has.
		function say( evt ) {
			var content = ( evt || {} ).content;
			// Ink is merged. Anything else would reset what the others are showing.
			if ( applying || ( joining && content && content.a !== 'all' ) ) return;
			var message = { state: deck.getState(), path: path, at: at, to: replyTo, content: content };
			transports.forEach( function ( send ) { send( message ); } );
		}

		// Announce all of it: annotate.js answers 'welcome' with the deck's ink.
		// `to` is the window that asked, if one did.
		function tell( to ) {
			replyTo = to;
			document.dispatchEvent( new CustomEvent( 'welcome' ) );
			say();
			replyTo = undefined;
		}

		// On opening and on reconnecting: ask what the others are showing, and say
		// what is here. annotate.js has this done again, as 'rejoin', once it is
		// ready for the answer.
		function join() {
			if ( !deck.isReady() ) return;
			questions.forEach( function ( ask ) { ask(); } );
			joining = true;
			if ( role !== 'audience' ) tell();
			joining = false;
		}
		document.addEventListener( 'rejoin', join );

		if ( role !== 'audience' ) {
			// Once the deck is ready: opening it is not choosing a slide.
			whenReady( function () {
				EVENTS.forEach( function ( name ) {
					deck.on( name, function () {
						// Later than whatever it follows, even if that device's clock is fast.
						if ( !applying ) at = Math.max( Date.now(), at + 1 ) + Math.random();
						say();
					} );
				} );
			} );
			document.addEventListener( 'send', say );
		}

		function take( message, local ) {
			applying = true;
			try { apply( message, local ); } finally { applying = false; }
		}

		/* ----------------------- the window next to this one ------------------ */
		// The revealjs-presenter app's two web views need no relay between them:
		// its bridge stands in for BroadcastChannel and sets __mpxBridgeInstalled.
		// A deck with no role given to it both talks and listens, so whichever one
		// you touch is the one that leads and there is nothing to set up.
		var channel = null;
		try { if ( window.__mpxBridgeInstalled && window.BroadcastChannel ) channel = new BroadcastChannel( 'reveal-multiplex' ); } catch ( e ) {}

		if ( channel ) {
			transports.push( function ( message ) { channel.postMessage( message ); } );
			questions.push( function () { channel.postMessage( { sync: true } ); } );
			channel.onmessage = function ( e ) {
				if ( !e.data ) return;
				if ( !e.data.sync ) take( e.data, true );
				else if ( role !== 'audience' ) tell( true );
			};
			whenReady( join );
		}

		/* -------------------- browsing away from the presenter ---------------- */
		// A window that is only watching still has a reason to look back a
		// slide, and being dragged forward again by the next message is worse
		// than not moving at all. One moved by hand stops following, says so,
		// and keeps the way back one tap away -- which is also what an iPad
		// accidentally opened in Display mode looks like: the first swipe
		// announces it rather than silently doing nothing.
		//
		// Only the slide is held back. Ink keeps arriving and is drawn on the
		// slide it was made on, so returning live finds the deck written up to
		// date rather than replaying the interval.
		var detached = false, missed = null, chip = null;

		// Element fullscreen paints only the fullscreen element's subtree, so
		// the overlays follow it in and back out.
		var OVERLAYS = '.multiplex-detached, .multiplex-notice, .multiplex-mode, .multiplex-latency';
		function layer() { return document.fullscreenElement || document.webkitFullscreenElement || document.body; }
		function relayer() {
			document.querySelectorAll( OVERLAYS ).forEach( function ( el ) { layer().appendChild( el ); } );
		}
		document.addEventListener( 'fullscreenchange', relayer );
		document.addEventListener( 'webkitfullscreenchange', relayer );

		// The deck can be ready before this script is reached.
		function whenReady( start ) { if ( deck.isReady() ) start(); else deck.on( 'ready', start ); }

		whenReady( scaleChip );
		window.addEventListener( 'resize', scaleChip );

		// A projected screen is not to carry a permanent caption either: the
		// messages fade once the window is left alone, and the pointer or a
		// slide change brings them back for a few seconds.
		var QUIET_MS = 5000, quiet = null;
		function wake() {
			document.documentElement.classList.remove( 'multiplex-quiet' );
			clearTimeout( quiet );
			quiet = setTimeout( function () { document.documentElement.classList.add( 'multiplex-quiet' ); }, QUIET_MS );
		}
		document.addEventListener( 'pointermove', wake, true );
		document.addEventListener( 'pointerdown', wake, true );
		deck.on( 'slidechanged', wake );

		if ( role === 'audience' ) whenReady( function () {
			deck.on( 'slidechanged', function () { if ( !applying ) detach(); } );
		} );

		function detach() {
			if ( detached ) return;
			detached = true;
			if ( !chip ) {
				chip = document.createElement( 'div' );
				chip.className = 'multiplex-detached';
				chip.textContent = 'Not following presenter';
				var back = document.createElement( 'button' );
				back.type = 'button';
				back.textContent = 'Return live';
				back.addEventListener( 'click', follow );
				chip.appendChild( back );
				layer().appendChild( chip );
			}
			chip.hidden = false;
		}

		// Match the slide's body text, whatever is scaling the slides.
		function scaleChip() {
			var r = deck.getSlidesElement().getBoundingClientRect(), c = deck.getConfig();
			document.documentElement.style.setProperty( '--chip-scale', Math.max( r.width, r.height ) / Math.max( c.width, c.height ) );
		}

		function follow() {
			detached = false;
			if ( chip ) chip.hidden = true;
			place( missed );
			missed = null;
			// Nothing was missed if the presenter has not moved since, and this
			// window is then sitting on a slide it chose by hand: ask.
			at = -Infinity;
			document.dispatchEvent( new CustomEvent( 'rejoin' ) );
		}

		/* ----------------------------- the relay ------------------------------ */

		// A second window in the iPad app hears all of it from the first.
		if ( role === 'audience' ? channel : !token ) return;

		var debug = false;
		try { debug = !!localStorage.getItem( 'multiplex-debug' ); } catch ( e ) {}

		var config = deck.getConfig().multiplexRelay || {};
		var server = handed.server || config.server || window.RevealMultiplex.server;
		if ( !server ) return;
		var socket = io.connect( server, {
			query: token ? { token: token, role: role } : {},
			transports: [ 'websocket', 'polling' ]
		} );

		socket.on( 'error', function ( err ) {
			// The token was rejected (expired, or the secret has changed).
			if ( String( err ).indexOf( 'unauthorized' ) >= 0 ) notice( 'Multiplex sign-in expired' );
		} );

		questions.push( function () { socket.emit( 'sync' ); } );
		socket.on( 'connect', join );

		socket.on( 'state', function ( message ) {
			// Another presenter is timing the trip there and back.
			if ( message && message.probe ) {
				if ( role === 'presenter' && !message.echo ) socket.emit( 'state', { probe: message.probe, echo: true } );
				return;
			}
			take( message, false );
			if ( channel ) channel.postMessage( message );
		} );

		if ( role === 'presenter' ) {
			transports.push( function ( message ) { socket.emit( 'state', message ); } );
			socket.on( 'sync', tell );
			// Latency readout, on the presenting device only (see probe() below).
			if ( debug ) probe( socket );
		}

		/* ---------------------------- following ------------------------------- */
		// Shared by both transports, which differ only in how the message got
		// here: `local` says it came over the channel, and travelled no further
		// than this device.
		function apply( message, local ) {
			if ( !message || message.path !== path ) return;
			if ( message.at > at ) {
				at = message.at;
				if ( detached ) missed = message.state;
				else place( message.state );
			} else if ( message.to && message.at < at && ( message.content || {} ).a !== 'all' ) {
				return;   // an answer from a window further behind than this one; ink is merged, so still wanted
			}
			if ( message.content ) {
				var event = new CustomEvent( 'received' );
				event.content = message.content;
				event.local = local;
				document.dispatchEvent( event );
			}
		}

		// Moving this deck is what sends messages and, on a window that is only
		// watching, what detaches it -- so every move made on this deck's
		// behalf goes through here, saying so while it happens. Saved and
		// restored rather than cleared: take() sets it around the whole of apply().
		function place( state ) {
			if ( !state || !moved( state ) ) return;
			var was = applying;
			applying = true;
			try { deck.setState( state ); } finally { applying = was; }
		}

		// Whether that message is about a slide we are not on. Every ink packet
		// carries the slide it was drawn on, so a stroke sends one of these for
		// every sample the pen takes -- and deck.setState() is not free: reveal
		// rewrites the slide's classes, its fragments, the background and the
		// progress bar whether or not any of them changed. Measured at 5ms a call
		// on a laptop, which at a pen's sampling rate is the entire frame budget
		// spent arriving again on the slide we had not left, and the ink comes
		// through a long way behind the pen. Reading the state back costs nothing
		// by comparison, so ask before telling.
		function moved( state ) {
			var here = deck.getState();
			return state.indexh !== here.indexh || state.indexv !== here.indexv ||
				state.indexf !== here.indexf ||
				!!state.paused !== !!here.paused || !!state.overview !== !!here.overview;
		}

		/* --------------------------- latency readout --------------------------- */
		// How long another device takes to see what you just did. Measured as a
		// round trip -- here to the relay to a second presenter, and back --
		// so it needs no agreement between the two devices' clocks, which would
		// otherwise swamp a number this small. One way is about half of it.
		//
		// Shown only where `multiplex-debug` has been set in localStorage.
		function probe( socket ) {
			var pending = null, samples = [];

			var pill = document.createElement( 'div' );
			pill.style.cssText = 'position:fixed;left:8px;top:8px;z-index:60;padding:3px 9px;' +
				'border-radius:999px;background:rgba(0,0,0,.6);color:#fff;font:12px/1.4 ui-monospace,monospace;' +
				'pointer-events:none;white-space:pre';
			pill.className = 'multiplex-latency';
			pill.textContent = 'latency …';
			layer().appendChild( pill );

			socket.on( 'state', function ( m ) {
				if ( !m || !m.echo || !pending || m.probe !== pending ) return;
				var rtt = Date.now() - pending;
				pending = null;
				samples.push( rtt );
				if ( samples.length > 20 ) samples.shift();

				var sorted = samples.slice().sort( function ( a, b ) { return a - b; } );
				var median = sorted[ Math.floor( sorted.length / 2 ) ];
				var worst = sorted[ sorted.length - 1 ];
				pill.textContent = 'one-way ~' + Math.round( median / 2 ) + 'ms' +
					'   (round trip ' + rtt + 'ms, median ' + median + ', worst ' + worst + ')';
			} );

			setInterval( function () {
				// Skip a beat rather than queue up when one goes unanswered.
				if ( pending && Date.now() - pending < 4000 ) return;
				pending = Date.now();
				socket.emit( 'state', { probe: pending } );
			}, 1000 );
		}

		/* ------------------------- the audience notice ------------------------- */
		// Deliberately small and quiet: this view is on a projector.

		function sayMode( text ) {
			var MODE_MS = 4000;   // long enough to read, short enough to miss
			var caption = document.createElement( 'div' );
			caption.className = 'multiplex-mode';
			caption.textContent = text;
			layer().appendChild( caption );
			setTimeout( function () { caption.remove(); }, MODE_MS );
		}

		var box;
		function notice( text ) {
			if ( !box ) {
				box = document.createElement( 'div' );
				box.className = 'multiplex-notice';
				layer().appendChild( box );
			}
			box.textContent = text;
			box.style.display = 'block';
			wake();
		}
	}
};
