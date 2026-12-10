using System.Web.Routing;

using Microsoft.VisualStudio.TestTools.UnitTesting;

using Rock.Web;

namespace Rock.Tests.Web
{
    [TestClass]
    public class RockRouteHandlerTests
    {
        [TestMethod]
        public void HasConfiguredRoutes_NullCollection_ReturnsFalse()
        {
            Assert.IsFalse( RockRouteHandler.HasConfiguredRoutes( null ) );
        }

        [TestMethod]
        public void HasConfiguredRoutes_EmptyCollection_ReturnsFalse()
        {
            var routes = new RouteCollection();

            Assert.IsFalse( RockRouteHandler.HasConfiguredRoutes( routes ) );
        }

        [TestMethod]
        public void HasConfiguredRoutes_PopulatedCollection_ReturnsTrue()
        {
            var routes = new RouteCollection();
            routes.Add( new Route( "", new RockRouteHandler() ) );

            Assert.IsTrue( RockRouteHandler.HasConfiguredRoutes( routes ) );
        }
    }
}
